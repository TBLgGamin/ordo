/**
 * A real terminal model of one pane: every byte the shell prints is parsed by a
 * headless xterm, so the daemon always knows the exact screen, scrollback and
 * modes. That state (not a replay of old bytes) is what a re-attaching window
 * receives, what readPane reads and what a cold restore is seeded from.
 */

import { SerializeAddon } from "@xterm/addon-serialize"
import { Terminal } from "@xterm/headless"

/**
 * Unparsed input above this is dropped so a flood can never reach xterm's 50 MB
 * discard limit. Attached windows are unaffected: they receive the raw bytes.
 */
const PENDING_MAX = 16 * 1024 * 1024
/** Most history lines serialised for a newly attached window. */
const LIVE_SCROLLBACK_MAX = 10000
const KITTY_STACK_MAX = 16
const CURSOR_VISIBLE_MODE = 25
/** Private modes the serialize addon does not emit but a program may have switched on. */
const EXTRA_MODES: ReadonlySet<number> = new Set([1005, 1006, 1015, 1016, 9001])

type CsiParams = readonly (number | number[])[]

/** The `index`th CSI parameter when it is a plain number (not a sub-parameter list). */
function numberAt(params: CsiParams, index: number): number | undefined {
	const value = params[index]
	return typeof value === "number" ? value : undefined
}

export class PaneScreen {
	private readonly term: Terminal
	private readonly serializer = new SerializeAddon()
	private readonly modes = new Set<number>()
	private readonly kittyFlags: number[] = []
	private readonly flushWaiters = new Set<() => void>()
	private cursorStyle: number | undefined
	private cursorHidden = false
	private pending = 0
	private disposed = false

	constructor(
		cols: number,
		rows: number,
		private readonly scrollback: number,
	) {
		this.term = new Terminal({
			cols: Math.max(1, cols),
			rows: Math.max(1, rows),
			scrollback,
			allowProposedApi: true,
		})
		this.term.loadAddon(this.serializer)
		this.trackExtraModes()
	}

	get cols(): number {
		return this.term.cols
	}

	get rows(): number {
		return this.term.rows
	}

	write(data: Uint8Array | string): void {
		if (this.disposed || data.length === 0 || this.pending > PENDING_MAX) return
		const length = data.length
		this.pending += length
		this.term.write(data, () => {
			this.pending -= length
		})
	}

	/**
	 * Run `cb` once everything written so far is parsed. It runs between chunk
	 * parses, so the screen is then exactly that state and nothing written after
	 * this call has been parsed yet. Dropped when the screen is already disposed.
	 */
	afterParsed(cb: () => void): void {
		if (!this.disposed) this.term.write("", cb)
	}

	/** Resolves once everything written so far is parsed (or the screen is disposed). */
	flush(): Promise<void> {
		const { promise, resolve } = Promise.withResolvers<void>()
		if (this.disposed) {
			resolve()
			return promise
		}
		this.flushWaiters.add(resolve)
		this.term.write("", () => {
			this.flushWaiters.delete(resolve)
			resolve()
		})
		return promise
	}

	resize(cols: number, rows: number): void {
		if (this.disposed || !Number.isFinite(cols) || !Number.isFinite(rows)) return
		const nextCols = Math.max(1, Math.trunc(cols))
		const nextRows = Math.max(1, Math.trunc(rows))
		if (nextCols === this.term.cols && nextRows === this.term.rows) return
		this.term.resize(nextCols, nextRows)
	}

	/** Exact state for a newly attached window: history, screen, alt buffer and modes. */
	serializeLive(): string {
		if (this.disposed) return ""
		let out = this.serializer.serialize({
			scrollback: Math.min(this.scrollback, LIVE_SCROLLBACK_MAX),
		})
		for (const mode of [...this.modes].sort((a, b) => a - b)) out += `\x1b[?${mode}h`
		if (this.cursorStyle !== undefined) out += `\x1b[${this.cursorStyle} q`
		for (const flags of this.kittyFlags) out += `\x1b[>${flags}u`
		if (this.cursorHidden) out += `\x1b[?${CURSOR_VISIBLE_MODE}l`
		return out
	}

	/**
	 * Normal-buffer history for a later cold restore (an alt-screen program is not
	 * restored; it is re-run). It always leaves the cursor at column 1 of the line
	 * below the last content with the SGR state reset, so the prompt that follows
	 * starts on a clean line. Empty string when there is nothing to restore.
	 */
	serializeCold(): string {
		if (this.disposed) return ""
		const buf = this.term.buffer.normal
		let lastRow = -1
		for (let row = this.term.rows - 1; row >= 0; row--) {
			if (buf.getLine(buf.baseY + row)?.translateToString(true)) {
				lastRow = row
				break
			}
		}
		if (lastRow < 0 && buf.baseY === 0) return ""
		const data = this.serializer.serialize({ excludeAltBuffer: true, excludeModes: true })
		return `${data}\x1b[0m\x1b[${Math.max(lastRow, 0) + 1};1H${lastRow >= 0 ? "\r\n" : ""}`
	}

	/** Plain text of the active buffer, last `maxLines` lines, trailing blank lines dropped. */
	text(maxLines: number): string {
		if (this.disposed) return ""
		const buf = this.term.buffer.active
		let end = buf.length
		while (end > 0 && (buf.getLine(end - 1)?.translateToString(true) ?? "").trim() === "") end--
		const lines: string[] = []
		for (let i = Math.max(0, end - Math.max(0, maxLines)); i < end; i++) {
			lines.push(buf.getLine(i)?.translateToString(true) ?? "")
		}
		return lines.join("\n")
	}

	dispose(): void {
		if (this.disposed) return
		this.disposed = true
		this.term.dispose()
		for (const resolve of this.flushWaiters) resolve()
		this.flushWaiters.clear()
	}

	/**
	 * The serialize addon replays the common modes but not cursor visibility, the
	 * extended mouse encodings, DECSCUSR or the kitty keyboard stack, so those are
	 * tracked here and appended to `serializeLive()`. Every handler returns false:
	 * xterm still applies its own default handling.
	 */
	private trackExtraModes(): void {
		const { parser } = this.term
		parser.registerCsiHandler({ prefix: "?", final: "h" }, (params) => this.setModes(params, true))
		parser.registerCsiHandler({ prefix: "?", final: "l" }, (params) => this.setModes(params, false))
		parser.registerCsiHandler({ intermediates: " ", final: "q" }, (params) => {
			this.cursorStyle = numberAt(params, 0) ?? 0
			return false
		})
		parser.registerCsiHandler({ prefix: ">", final: "u" }, (params) => {
			this.kittyFlags.push(numberAt(params, 0) ?? 0)
			if (this.kittyFlags.length > KITTY_STACK_MAX) this.kittyFlags.shift()
			return false
		})
		parser.registerCsiHandler({ prefix: "<", final: "u" }, (params) => {
			const count = Math.max(1, numberAt(params, 0) ?? 1)
			this.kittyFlags.length = Math.max(0, this.kittyFlags.length - count)
			return false
		})
		parser.registerCsiHandler({ prefix: "=", final: "u" }, (params) => {
			const flags = numberAt(params, 0) ?? 0
			const mode = numberAt(params, 1)
			const top = this.kittyFlags.at(-1) ?? 0
			const next = mode === 2 ? top | flags : mode === 3 ? top & ~flags : flags
			if (this.kittyFlags.length === 0) this.kittyFlags.push(next)
			else this.kittyFlags[this.kittyFlags.length - 1] = next
			return false
		})
		// RIS (full reset) forgets everything tracked here.
		parser.registerEscHandler({ final: "c" }, () => {
			this.modes.clear()
			this.kittyFlags.length = 0
			this.cursorStyle = undefined
			this.cursorHidden = false
			return false
		})
	}

	private setModes(params: CsiParams, on: boolean): boolean {
		for (const param of params) {
			if (typeof param !== "number") continue
			if (param === CURSOR_VISIBLE_MODE) this.cursorHidden = !on
			else if (EXTRA_MODES.has(param)) {
				if (on) this.modes.add(param)
				else this.modes.delete(param)
			}
		}
		return false
	}
}
