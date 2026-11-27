import { existsSync, rmSync, writeFileSync } from "node:fs"
import type { Socket, Subprocess } from "bun"
import { RESTORE_PROGRAMS, SCROLLBACK_LINES, SEND_ENTER_DELAY_MS } from "../core/config"
import type {
	AttachClientMsg,
	ControlEvent,
	ControlRequest,
	Hello,
	PaneState,
} from "../core/daemonProtocol"
import { encode, type LineDecoder } from "../core/protocol"
import { type AgentSession, isSimpleCommand, programOf } from "../core/relaunch"
import { seedPath, snapshotPath } from "../core/session"
import { createPaneJob, type PaneJob } from "../platform/procKill"
import { defaultShell, paneShellLaunch, shellKind } from "../platform/shell"
import { PaneScreen } from "./screen"
import { readSnapshot, removeLegacyCapture, removePaneFiles, writeSnapshot } from "./snapshot"
import type { SocketWriter } from "./socketWriter"
import { CommandLineTracker, type ShellMark, TitleStripper } from "./vt"

const SNAPSHOT_INTERVAL_MS = 2000
/** A window that already has history waits this long for its real size before it attaches anyway. */
const ATTACH_SETTLE_MS = 400
/** Grace between a pane's last window dropping and the pane being purged. */
const PURGE_GRACE_MS = 750
/** Longest a pane waits for its shell's first prompt before typing the relaunch command anyway. */
const PROMPT_FALLBACK_MS = 5000
/** Same for a shell that has no integration (cmd.exe, sh): it will never emit a prompt mark. */
const PROMPT_FALLBACK_PLAIN_MS = 800
const SEED_FILE_TTL_MS = 15000
const RESTORED_BANNER = "\x1b[2m──────── restored ────────\x1b[0m\r\n"
/** CAN aborts a half-received sequence, then a soft reset, leave the alt screen and clear everything. */
const RESYNC_PREFIX = "\x18\x1b[!p\x1b[?1049l\x1b[0m\x1b[H\x1b[2J\x1b[3J"
const PASTE_START = "\x1b[200~"
const PASTE_END = "\x1b[201~"
const RELAUNCH_MAX_LENGTH = 2000

const encoder = new TextEncoder()
const RESYNC_BYTES = encoder.encode(RESYNC_PREFIX)

export interface SockState {
	decoder: LineDecoder<Hello | ControlRequest | AttachClientMsg>
	writer?: SocketWriter
	kind?: "control" | "attach"
	paneKey?: string
	/** For a control connection: the session its orchestrator owns. */
	ownedSession?: string
}

export interface PaneOpts {
	cwd?: string
	color?: string
	/** Cold restore: seed the pane from its saved snapshot. Absent → a fresh pane that inherits nothing. */
	restore?: boolean
	/** Restore only: the exact command line to re-run once the shell is ready. */
	relaunch?: string
	/** Type this whitelisted program into the shell once it is ready. */
	launch?: string
}

/**
 * Why a pane ended. It decides whether the pane's files are kept ("shutdown" keeps
 * them for a later cold restore) and which event the daemon reports.
 */
export type EndReason = "exit" | "kill" | "purge" | "shutdown"

/** A window that has said hello but is not receiving live output yet. */
interface Attaching {
	sock: Socket<SockState>
	cols: number
	rows: number
	/** Output that arrived after the screen state was captured; sent right after it. */
	held: Uint8Array[]
	timer?: ReturnType<typeof setTimeout>
	started: boolean
	/** A window that fell behind and is being repainted: keeps its size, gets a reset first. */
	resync: boolean
}

/** Close a client window now: end() only half-closes, so the window lingers until it also closes. */
function closeSocket(sock: Socket<SockState>): void {
	try {
		sock.terminate()
	} catch {
		try {
			sock.end()
		} catch {}
	}
}

function hasControlChars(s: string): boolean {
	for (let i = 0; i < s.length; i++) {
		const code = s.charCodeAt(i)
		if (code < 0x20 || code === 0x7f) return true
	}
	return false
}

/** The command line to re-run on restore, or undefined unless it is one plain whitelisted command. */
function validRelaunch(cmd: unknown): string | undefined {
	if (typeof cmd !== "string" || cmd === "" || cmd.length > RELAUNCH_MAX_LENGTH) return undefined
	if (hasControlChars(cmd) || !isSimpleCommand(cmd)) return undefined
	const program = programOf(cmd)
	return program !== undefined && RESTORE_PROGRAMS.has(program) ? cmd : undefined
}

/** A bare whitelisted program name to launch in a fresh pane. */
function validLaunch(program: unknown): string | undefined {
	if (typeof program !== "string" || !/^[a-zA-Z0-9._-]+$/.test(program)) return undefined
	return RESTORE_PROGRAMS.has(program.toLowerCase()) ? program : undefined
}

/**
 * Bracketed-paste markers inside text would end the paste early and run the rest as
 * typing. Removing one can join its neighbours into a new marker, so repeat.
 */
function stripPasteMarkers(text: string): string {
	let out = text
	let previous: string
	do {
		previous = out
		out = out.replaceAll(PASTE_START, "").replaceAll(PASTE_END, "")
	} while (out !== previous)
	return out
}

/**
 * One live pane: a shell in a ConPTY/PTY, a terminal model of its screen
 * (PaneScreen) and the windows attached to it. A window that attaches (or
 * re-attaches) receives the screen's exact state, not a replay of old output.
 */
export class Pane {
	readonly term: Bun.Terminal
	readonly state: PaneState
	/** True when this pane was seeded from a saved snapshot (a cold restore). */
	readonly restored: boolean
	private readonly child: Subprocess
	private job: PaneJob | null
	private readonly screen: PaneScreen
	private readonly stripper: TitleStripper
	private readonly commands = new CommandLineTracker()
	private readonly clients = new Set<Socket<SockState>>()
	private readonly attaching = new Map<Socket<SockState>, Attaching>()
	private static readonly ATTACH_ACK = encode({ ok: true })
	private lastFg: string | null | undefined
	/** True while detachAll() is closing windows on purpose (don't treat as a user close). */
	private detaching = false
	/** True once there is content worth keeping intact across a window re-attach. */
	private hasHistory: boolean
	/** True once the shell has reported a command line: its marks, not typed input, are the truth. */
	private integrated = false
	private pendingLine: string | undefined
	private ptyCols: number
	private ptyRows: number
	private snapshotsEnabled = true
	private snapshotTimer?: ReturnType<typeof setTimeout>
	private purgeTimer?: ReturnType<typeof setTimeout>
	private promptTimer?: ReturnType<typeof setTimeout>
	private seedTimer?: ReturnType<typeof setTimeout>
	private promptFired = false
	private readonly promptCallbacks: Array<() => void> = []
	private killReason?: Exclude<EndReason, "exit">
	private snapshotErrorLogged = false
	private saving: Promise<void> = Promise.resolve()
	private sendChain: Promise<void> = Promise.resolve()
	private disposed = false

	/** A pane is alive only while its shell process is actually running. */
	get alive(): boolean {
		return this.state.live && this.child.exitCode === null && !this.child.killed
	}

	/** Settles when the latest snapshot write has finished. */
	get flushed(): Promise<void> {
		return this.saving
	}

	/** False while the shell's own marks already say nothing is running: no process scan needed. */
	get needsForegroundScan(): boolean {
		return this.alive && !(this.integrated && this.state.running === undefined)
	}

	constructor(
		readonly session: string,
		readonly pane: string,
		opts: PaneOpts,
		private readonly onEvent: (e: ControlEvent) => void,
		private readonly onExit: (reason: EndReason) => void,
	) {
		const shell = defaultShell()
		const kind = shellKind(shell)
		const cwd = opts.cwd
		this.state = { pane, cwd, color: opts.color, live: true }

		// A pane that is not being restored never inherits what an earlier pane of the
		// same name left behind. A restored one keeps its snapshot; the raw captures
		// of an older ordo are never read.
		if (opts.restore) removeLegacyCapture(session, pane)
		else removePaneFiles(session, pane)

		const snap = opts.restore ? readSnapshot(snapshotPath(session, pane)) : null
		this.screen = new PaneScreen(snap?.cols ?? 80, snap?.rows ?? 24, SCROLLBACK_LINES)
		this.restored = snap !== null && snap.data !== ""
		this.hasHistory = this.restored

		// Cold restore: bring the saved history back before the new shell starts.
		//  - "console": a PowerShell prints it itself, before its first prompt. What the
		//    shell prints keeps ConPTY in step with the screen; text painted behind its
		//    back would be overwritten by ConPTY's absolute cursor addressing.
		//  - "direct-clear": any other Windows shell. The history goes into the model
		//    and is pushed out of the viewport, so the (blank) screen ConPTY believes in
		//    matches the model.
		//  - "direct": POSIX ptys have no such buffer, the history just goes in.
		let seedMode: "console" | "direct-clear" | "direct" | undefined
		let seedFile: string | undefined
		if (snap !== null && this.restored) {
			const seedText = `${snap.data}${RESTORED_BANNER}`
			if (process.platform === "win32" && kind === "pwsh") {
				try {
					seedFile = seedPath(session, pane)
					writeFileSync(seedFile, seedText)
					seedMode = "console"
				} catch (err) {
					seedFile = undefined
					console.error(`[ordo daemon] could not write the seed for ${pane}:`, err)
				}
			}
			if (seedMode === undefined) {
				if (process.platform === "win32") {
					seedMode = "direct-clear"
					this.screen.write(`${seedText}${"\r\n".repeat(this.screen.rows)}\x1b[H`)
				} else {
					seedMode = "direct"
					this.screen.write(seedText)
				}
			}
		}
		if (seedFile !== undefined) {
			// A half-printed seed must never overwrite the good snapshot.
			this.snapshotsEnabled = false
			const file = seedFile
			const dropSeed = () => {
				try {
					rmSync(file, { force: true })
				} catch {}
			}
			this.onPromptReady(() => {
				this.snapshotsEnabled = true
				dropSeed()
			})
			this.seedTimer = setTimeout(dropSeed, SEED_FILE_TTL_MS)
		}

		this.stripper = new TitleStripper({
			suppressStartupClears: this.restored && seedMode !== "console",
			onCwd: (path) => {
				if (path !== this.state.cwd) {
					this.state.cwd = path
					this.emitState()
				}
			},
			onMark: (mark) => this.onMark(mark),
		})

		this.ptyCols = this.screen.cols
		this.ptyRows = this.screen.rows
		const launch = paneShellLaunch(shell, { seedFile })
		let term: Bun.Terminal | undefined
		let child: Subprocess
		try {
			term = new Bun.Terminal({
				cols: this.ptyCols,
				rows: this.ptyRows,
				name: "xterm-256color",
				data: (_t, chunk) => {
					const clean = this.stripper.push(chunk)
					if (clean.byteLength > 0) this.handleOutput(clean)
				},
			})
			child = Bun.spawn([shell, ...launch.args], {
				terminal: term,
				cwd: cwd && existsSync(cwd) ? cwd : undefined,
				env: { ...process.env, ...launch.env, ORDO_SESSION: session, ORDO_PANE: pane },
				onExit: () => this.dispose(this.killReason ?? "exit"),
			})
		} catch (err) {
			try {
				term?.close()
			} catch {}
			clearTimeout(this.seedTimer)
			if (seedFile !== undefined) {
				try {
					rmSync(seedFile, { force: true })
				} catch {}
			}
			this.screen.dispose()
			throw err
		}
		this.term = term
		this.child = child
		this.state.pid = child.pid
		this.job = createPaneJob()
		if (this.job && child.pid !== undefined && !this.job.assign(child.pid)) {
			this.job.terminate()
			this.job = null
		}

		this.promptTimer = setTimeout(
			() => this.firePromptReady(),
			kind === "other" ? PROMPT_FALLBACK_PLAIN_MS : PROMPT_FALLBACK_MS,
		)
		// Type the command once the shell is ready for it (at its first prompt, which
		// for a restored PowerShell is after the seed has been printed).
		const command = validLaunch(opts.launch) ?? validRelaunch(opts.relaunch)
		if (command !== undefined) {
			this.onPromptReady(() => {
				if (this.state.live) this.term.write(`${command}\r`)
			})
		}
	}

	/** Run `cb` once, when the shell first shows a prompt (or the fallback timer gives up waiting). */
	private onPromptReady(cb: () => void): void {
		if (this.promptFired) cb()
		else this.promptCallbacks.push(cb)
	}

	private firePromptReady(): void {
		if (this.promptFired) return
		this.promptFired = true
		clearTimeout(this.promptTimer)
		for (const cb of this.promptCallbacks.splice(0)) cb()
	}

	/** What the shell's integration script reported (see platform/shell.ts). */
	private onMark(mark: ShellMark): void {
		switch (mark.kind) {
			case "command-line":
				// Only a shell that reports command lines is trusted over typed-input
				// tracking and the process scan: one that reports prompts alone (bash
				// < 4.4, PowerShell without PSReadLine, a foreign OSC 133 setup) would
				// otherwise lose lastCommand and the running program altogether.
				this.integrated = true
				this.pendingLine = mark.text
				break
			case "command-start": {
				const line = this.pendingLine?.trim()
				this.pendingLine = undefined
				// A new command means the agent conversation of the previous one is no
				// longer this pane's current one; an agent's hook reports it again.
				let changed = this.state.agentSession !== undefined
				this.state.agentSession = undefined
				if (line) {
					this.state.running = line
					this.state.lastCommand = line
					changed = true
				}
				if (changed) this.emitState()
				break
			}
			case "prompt":
				if (this.state.running !== undefined) {
					this.state.running = undefined
					this.emitState()
				}
				this.firePromptReady()
				break
		}
	}

	/** Called by the daemon's shared foreground scan with this pane's resolved program. */
	updateForeground(name: string | null): void {
		if (!this.alive || name === this.lastFg) return
		this.lastFg = name
		this.state.foreground = name ?? undefined
		this.emitState()
	}

	/** The agent CLI running here reported which conversation it has open. */
	setAgentSession(session: AgentSession): void {
		this.state.agentSession = session
		this.emitState()
	}

	private handleOutput(clean: Uint8Array): void {
		this.screen.write(clean)
		// Windows whose screen capture is under way get what arrives after it. This must
		// precede the clients loop: a client that falls behind starts such a capture
		// there, and the chunk it just missed is already part of that capture.
		for (const entry of this.attaching.values()) {
			if (entry.started) entry.held.push(clean)
		}
		for (const c of this.clients) c.data.writer?.write(clean)
		this.scheduleSnapshot()
	}

	private emitState(): void {
		this.onEvent({ event: "pane", session: this.session, state: { ...this.state } })
	}

	/**
	 * Attach a window. It receives the screen's exact state, then live output. A
	 * window that opens at a default size and is tiled a moment later would resize
	 * a running TUI twice, so one with history waits briefly for its real size.
	 */
	attach(sock: Socket<SockState>, cols: number, rows: number): void {
		// A fresh attach (e.g. a restore) clears any prior "detaching" intent so a
		// later genuine window-close is recognized as a user close.
		this.detaching = false
		this.cancelPurge()
		const entry: Attaching = { sock, cols, rows, held: [], started: false, resync: false }
		this.attaching.set(sock, entry)
		if ((cols === this.screen.cols && rows === this.screen.rows) || !this.hasHistory) {
			this.finishAttach(entry)
		} else {
			entry.timer = setTimeout(() => this.finishAttach(entry), ATTACH_SETTLE_MS)
		}
	}

	/** A window reported its size: the first report of an attaching window completes its attach. */
	resizeFrom(sock: Socket<SockState>, cols: number, rows: number): void {
		const entry = this.attaching.get(sock)
		if (entry && !entry.resync) {
			entry.cols = cols
			entry.rows = rows
			this.finishAttach(entry)
			return
		}
		this.resize(cols, rows)
	}

	private finishAttach(entry: Attaching): void {
		if (entry.started) return
		entry.started = true
		clearTimeout(entry.timer)
		// The callback runs between chunk parses: the screen is exactly the output seen
		// so far, and everything after it is collected in entry.held.
		this.screen.afterParsed(() => {
			try {
				this.completeAttach(entry)
			} catch (err) {
				console.error(`[ordo daemon] attach of ${this.pane} failed:`, err)
				closeSocket(entry.sock)
			}
		})
	}

	private completeAttach(entry: Attaching): void {
		const { sock } = entry
		if (this.disposed || this.attaching.get(sock) !== entry) return
		this.attaching.delete(sock)
		if (!entry.resync) this.resize(entry.cols, entry.rows)
		const writer = sock.data.writer
		if (writer) {
			writer.write(entry.resync ? RESYNC_BYTES : Pane.ATTACH_ACK)
			writer.write(encoder.encode(this.screen.serializeLive()))
			for (const chunk of entry.held) writer.write(chunk)
		}
		this.clients.add(sock)
		this.hasHistory = true
	}

	/**
	 * A window fell too far behind to be fed incrementally: drop what is queued for it
	 * and repaint it from the screen state. False when the socket is not a live client.
	 */
	resync(sock: Socket<SockState>): boolean {
		if (!this.clients.delete(sock)) return false
		sock.data.writer?.reset()
		const entry: Attaching = {
			sock,
			cols: this.screen.cols,
			rows: this.screen.rows,
			held: [],
			started: false,
			resync: true,
		}
		this.attaching.set(sock, entry)
		this.finishAttach(entry)
		return true
	}

	detach(sock: Socket<SockState>): void {
		const entry = this.attaching.get(sock)
		clearTimeout(entry?.timer)
		this.attaching.delete(sock)
		this.clients.delete(sock)
		// The user closed this pane's window (its last client dropped, and we weren't
		// asked to detach the whole session) → permanently remove the pane: kill the
		// shell and delete its files. Closing Windows Terminal or logging off drops the
		// pane windows a few ms before the command center, so the purge waits a moment:
		// by then detachAll() has told us this is a detach, not a user close.
		if (!this.detaching && this.noWindows() && this.state.live && !this.purgeTimer) {
			this.purgeTimer = setTimeout(() => {
				this.purgeTimer = undefined
				if (!this.detaching && this.noWindows() && this.state.live) this.kill("purge")
			}, PURGE_GRACE_MS)
		}
	}

	private noWindows(): boolean {
		return this.clients.size === 0 && this.attaching.size === 0
	}

	private cancelPurge(): void {
		clearTimeout(this.purgeTimer)
		this.purgeTimer = undefined
	}

	/** Close every attached client (their windows), but keep the shell alive. */
	detachAll(): void {
		this.detaching = true
		this.cancelPurge()
		for (const c of this.clients) closeSocket(c)
		this.clients.clear()
		for (const entry of this.attaching.values()) {
			clearTimeout(entry.timer)
			closeSocket(entry.sock)
		}
		this.attaching.clear()
		void this.saveSnapshot()
	}

	input(bytes: Uint8Array): void {
		if (!this.state.live) return
		this.term.write(bytes)
		// An integrated shell reports the exact line it runs (typed input would also
		// capture passwords); only a shell without integration needs this guess.
		if (this.integrated) return
		const cmd = this.commands.feed(bytes)
		if (cmd) {
			this.state.lastCommand = cmd
			this.emitState()
		}
	}

	/** Messages to one pane are typed one at a time: paste → delay → Enter never interleaves. */
	sendTyped(text: string, enter: boolean, raw = false): Promise<void> {
		const run = async (): Promise<void> => {
			if (!this.state.live) return
			if (raw) {
				this.term.write(text)
				if (enter) this.term.write("\r")
				return
			}
			this.term.write(`${PASTE_START}${stripPasteMarkers(text)}${PASTE_END}`)
			if (enter) {
				await Bun.sleep(SEND_ENTER_DELAY_MS)
				if (this.state.live) this.term.write("\r")
			}
		}
		this.sendChain = this.sendChain.then(run, run)
		return this.sendChain
	}

	interrupt(): void {
		if (!this.state.live) return
		this.term.write(new Uint8Array([0x03]))
	}

	async readText(lines: number): Promise<string> {
		await this.screen.flush()
		return this.screen.text(lines)
	}

	resize(cols: number, rows: number): void {
		if (!this.state.live) return
		this.screen.resize(cols, rows)
		const nextCols = this.screen.cols
		const nextRows = this.screen.rows
		if (nextCols === this.ptyCols && nextRows === this.ptyRows) return
		try {
			this.term.resize(nextCols, nextRows)
			this.ptyCols = nextCols
			this.ptyRows = nextRows
		} catch {}
	}

	private scheduleSnapshot(): void {
		if (this.snapshotTimer || this.disposed || !this.snapshotsEnabled) return
		this.snapshotTimer = setTimeout(() => {
			this.snapshotTimer = undefined
			void this.saveSnapshot()
		}, SNAPSHOT_INTERVAL_MS)
	}

	/** Write the pane's terminal state to disk (one write at a time; never rejects). */
	saveSnapshot(): Promise<void> {
		this.saving = this.saving.then(async () => {
			if (this.disposed || !this.snapshotsEnabled) return
			try {
				await this.screen.flush()
				const data = this.screen.serializeCold()
				if (data === "") return
				await writeSnapshot(snapshotPath(this.session, this.pane), {
					v: 1,
					cols: this.screen.cols,
					rows: this.screen.rows,
					data,
				})
			} catch (err) {
				if (!this.snapshotErrorLogged) {
					this.snapshotErrorLogged = true
					console.error(`[ordo daemon] could not save the snapshot of ${this.pane}:`, err)
				}
			}
		})
		return this.saving
	}

	kill(reason: "kill" | "purge" | "shutdown" = "kill"): void {
		this.killReason ??= reason
		if (this.job) {
			this.job.terminate()
			this.job = null
		} else {
			try {
				this.child.kill()
			} catch {}
		}
		this.dispose(this.killReason ?? reason)
	}

	private dispose(reason: EndReason): void {
		if (this.disposed) return
		this.disposed = true
		this.state.live = false
		for (const timer of [this.snapshotTimer, this.purgeTimer, this.promptTimer, this.seedTimer]) {
			clearTimeout(timer)
		}
		if (this.job) {
			this.job.terminate()
			this.job = null
		}
		// Files stay for a daemon shutdown (that is what a cold restore reads); a pane
		// that is gone for good takes them with it, after any snapshot in flight lands.
		const saving = this.saving
		void saving.then(() => {
			if (reason !== "shutdown") removePaneFiles(this.session, this.pane)
			this.screen.dispose()
		})
		try {
			this.term.close()
		} catch {}
		for (const c of this.clients) closeSocket(c)
		this.clients.clear()
		for (const entry of this.attaching.values()) {
			clearTimeout(entry.timer)
			closeSocket(entry.sock)
		}
		this.attaching.clear()
		this.onExit(reason)
	}
}
