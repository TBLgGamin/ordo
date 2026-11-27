import { appendFileSync } from "node:fs"
import { join } from "node:path"
import {
	BoxRenderable,
	bg,
	bold,
	type CliRenderer,
	decodePasteBytes,
	fg,
	type KeyEvent,
	type PasteEvent,
	StyledText,
	TextRenderable,
} from "@opentui/core"
import { type AgentActivity, agentOf } from "../app/activity"
import { Orchestrator } from "../app/orchestrator"
import { errMessage } from "../core/errors"
import { ordoDir } from "../core/session"
import { animateOnce, attachAnimations, spin } from "./anim"
import {
	handleKey,
	handlePaste,
	type InputAction,
	type InputMode,
	type InputResult,
	type InputState,
	type KeyLike,
	type View,
} from "./input"
import type { LaunchIntent, PaneSeed } from "./launch"
import type { LogEntry } from "./logstore"
import type { OfficeEffect } from "./office/pointer"
import type { ActorInput } from "./office/scene"
import {
	enabledStations,
	type LibraryEntry,
	loadLibrary,
	saveStationToggles,
} from "./office/stations"
import { createOfficeView, type PickerEvent } from "./office/view"
import { ACCENT, BG, DANGER, FG, FG_DIM, FG_MUTED, mixHex, SURFACE_HI, WARN } from "./theme"
import { createActivityLog } from "./views/activityLog"
import { createHero, HERO_RECENT_LINES } from "./views/hero"
import { createSidebar } from "./views/sidebar"
import { createStatusBar, type StatusCommand } from "./views/statusBar"

/** Below this width the sidebar stacks on top of the main area instead of beside it. */
const NARROW_COLS = 64
/** Below this width the statusline switches to its short labels. */
const COMPACT_BAR_COLS = 90
/** The office's commands need more width than the activity view's: below this they use short labels too. */
const OFFICE_COMPACT_BAR_COLS = 124
/** Below this height the wordmark in the sidebar is hidden. */
const LOGO_MIN_ROWS = 18
/** Sidebar width by terminal width (wide / medium). */
const WIDE_COLS = 92
const SIDEBAR_WIDE = 34
const SIDEBAR_MEDIUM = 28
/** Below this width the header drops its view tabs. */
const TABS_MIN_COLS = 44
/** Side margin of the header in the office, lining its text up with the canvas. */
const OFFICE_GUTTER = 2
/** The cross-fades into the office and back out of it, in ms. */
const ENTER_MS = 700
const EXIT_MS = 600
/** How long the latest warning or error stays under the office canvas, in ms. */
const NOTICE_MS = 4000

/** The status chip to flash when a key moves the input into a mode. */
const MODE_FLASH: Partial<Record<InputMode, string>> = {
	rename: "r",
	confirmDelete: "d",
	prompt: "p",
	confirmKill: "x",
	stations: "s",
}

/** Append an unexpected error to launcher.log; the TUI owns the screen, so nothing else would. */
function logLauncherError(err: unknown): void {
	try {
		const text = err instanceof Error ? (err.stack ?? err.message) : String(err)
		appendFileSync(join(ordoDir(), "launcher.log"), `${new Date().toISOString()} ${text}\n`)
	} catch {}
}

// ---------------------------------------------------------------------------
// Command center — a session launcher/browser; `n` new, `a` add pane, `↵` open
// ---------------------------------------------------------------------------
export async function runOrchestrator(renderer: CliRenderer, launch: LaunchIntent) {
	const orchestrator = new Orchestrator()
	attachAnimations(renderer)

	// Input state: "rename" awaits text typed into the input line; "confirmDelete"
	// waits for a y/n; "none" is the resting state where the single-key commands act.
	let buffer = ""
	let mode: InputMode = "none"
	let pendingDelete = ""
	let pendingKill = ""
	let promptTarget = ""

	// Which view fills the main area: the activity log (or the launcher hero).
	let view: View = "activity"

	// `v` toggles the verbose log view (everything, timestamped).
	let verbose = false

	// Latest agent-reported status per pane (from `status` events), keyed by pane
	// id; pruned when panes change.
	const agentStatus = new Map<string, { status: string; task?: string }>()
	// What each pane's agent is doing now (from `activity` events); pruned likewise.
	const activity = new Map<string, AgentActivity>()

	// The office dissolves in over the log (and back); view changes wait for it to finish.
	let transitioning = false

	// The latest warning or error, echoed under the office canvas for a few seconds: the
	// log is out of sight there.
	let notice: { text: string; level: "warn" | "error" } | undefined
	let noticeTimer: ReturnType<typeof setTimeout> | undefined

	// Layout: the body (sessions sidebar beside the main area — stacked on narrow
	// terminals), then a one-line statusline of commands. No borders: panels are
	// told apart by their background.
	const root = new BoxRenderable(renderer, {
		id: "root",
		flexDirection: "column",
		padding: 1,
		flexGrow: 1,
		backgroundColor: BG,
	})
	renderer.root.add(root)

	const body = new BoxRenderable(renderer, { id: "body", flexDirection: "row", flexGrow: 1 })
	root.add(body)

	const sidebar = createSidebar(renderer, {
		liveId: () => orchestrator.sessionId,
		activity: (pane) => activity.get(pane),
		statuses: agentStatus,
		onOpen: (id) => void doOpen(id),
		onDelete: (id) => armDelete(id),
		onError: () => appendLog("session list error", "error"),
	})
	body.add(sidebar.node)

	// --- main area: header, then the hero or the activity log, then the input line
	const main = new BoxRenderable(renderer, {
		id: "main",
		flexDirection: "column",
		flexGrow: 1,
		marginLeft: 2,
	})
	body.add(main)

	// Header: the session's title and id on the left, the view tabs on the right.
	const header = new BoxRenderable(renderer, {
		id: "header",
		flexDirection: "row",
		justifyContent: "space-between",
		flexShrink: 0,
		height: 1,
		marginBottom: 1,
	})
	main.add(header)

	const headerTitle = new TextRenderable(renderer, {
		id: "headerTitle",
		content: "",
		flexShrink: 1,
		wrapMode: "none",
		truncate: true,
		selectable: false,
	})
	header.add(headerTitle)

	const tabs = new BoxRenderable(renderer, {
		id: "tabs",
		flexDirection: "row",
		flexShrink: 0,
		marginLeft: 2,
	})
	header.add(tabs)

	const activityTab = new TextRenderable(renderer, {
		id: "tabActivity",
		content: "",
		selectable: false,
		onMouseDown: () => setView("activity"),
	})
	tabs.add(activityTab)
	const officeTab = new TextRenderable(renderer, {
		id: "tabOffice",
		content: "",
		selectable: false,
		onMouseDown: () => setView("office"),
	})
	tabs.add(officeTab)

	// The content area holds the launcher hero or the activity log, one at a time.
	const content = new BoxRenderable(renderer, {
		id: "content",
		flexGrow: 1,
		flexDirection: "column",
		position: "relative",
		onSizeChange: () => hero.fit(content.height),
	})
	main.add(content)

	const hero = createHero(renderer)
	content.add(hero.node)
	const log = createActivityLog(renderer)
	content.add(log.node)

	// The office: a pixel-art room laid over the content area while it is shown.
	const office = createOfficeView(renderer, {
		onEffect: handleOfficeEffect,
		onPicker: handlePicker,
	})
	content.add(office.node)

	// The input line — empty at rest (the actions live in the statusline), a busy
	// spinner while an action runs, a prompt while typing a title or confirming
	// a delete.
	const inputLine = new TextRenderable(renderer, {
		id: "inputLine",
		content: "",
		fg: FG,
		flexShrink: 0,
		height: 1,
		marginTop: 1,
		wrapMode: "none",
		selectable: false,
	})
	main.add(inputLine)

	// --- header ------------------------------------------------------------------
	/** The session's title and id, or the launcher. `ink` tints the title (the error flash). */
	function renderHeader(ink: string = FG): void {
		const id = orchestrator.sessionId
		const title = orchestrator.sessionTitle
		if (!id) {
			headerTitle.content = new StyledText([fg(FG_MUTED)("launcher")])
		} else if (title) {
			headerTitle.content = new StyledText([bold(fg(ink)(title)), fg(FG_DIM)(` · ${id}`)])
		} else {
			headerTitle.content = new StyledText([bold(fg(ink)(id))])
		}
	}

	function renderTabs(): void {
		const tab = (label: string, active: boolean) =>
			active ? bold(fg(FG)(bg(SURFACE_HI)(label))) : fg(FG_DIM)(label)
		activityTab.content = new StyledText([
			tab(verbose ? " activity · all " : " activity ", view === "activity"),
		])
		officeTab.content = new StyledText([tab(" office ", view === "office")])
	}

	/** Show the hero while the launcher has nothing to show; the log otherwise. */
	function syncContent(): void {
		const showHero = !orchestrator.hasSession && !verbose
		const becameHero = showHero && !hero.node.visible
		hero.node.visible = showHero
		log.node.visible = !showHero
		if (becameHero) hero.setRecent(log.store.visible(false, HERO_RECENT_LINES))
	}

	// --- log ---------------------------------------------------------------------
	/** Append one entry: store it, and render it if the current view shows it. */
	function appendEntry(entry: LogEntry): void {
		log.append(entry, verbose)
		if (hero.node.visible) hero.setRecent(log.store.visible(false, HERO_RECENT_LINES))
		// In the office the log is out of sight: warnings and errors echo under the canvas.
		if (view === "office" && (entry.level === "warn" || entry.level === "error")) {
			showNotice(entry.text.replace(/^·\s*/, ""), entry.level)
		}
		// Errors also flash the header title so they register at the edge of vision.
		if (entry.level === "error") {
			animateOnce(
				(t) => {
					try {
						renderHeader(mixHex(DANGER, FG, t))
					} catch {}
				},
				{ duration: 500 },
			)
		}
	}

	function appendLog(message: string, level: "info" | "warn" | "error" = "info"): void {
		appendEntry({ ts: Date.now(), kind: "action", level, text: message })
	}

	/** The user's own inputs and their direct feedback — the default view. */
	function appendUser(message: string, level: "info" | "warn" | "error" = "info"): void {
		appendEntry({ ts: Date.now(), kind: "user", level, text: message })
	}

	/** Low-level chatter: only visible in the verbose view. */
	function appendEvent(message: string): void {
		appendEntry({ ts: Date.now(), kind: "event", level: "info", text: message })
	}

	function toggleVerbose(): void {
		verbose = !verbose
		appendUser(verbose ? "verbose on" : "verbose off")
		log.render(verbose)
		renderTabs()
		syncContent()
	}

	// --- busy spinner ------------------------------------------------------------
	// While any orchestrator action is in flight, the resting input line shows a
	// spinner with the action's verb.
	let busyCount = 0
	let busyLabel = ""
	let spinFrame = "⠋"
	let stopSpin: (() => void) | undefined

	function busy<T>(label: string, work: Promise<T>): Promise<T> {
		busyCount++
		busyLabel = label
		if (!stopSpin) {
			stopSpin = spin((frame) => {
				spinFrame = frame
				if (mode === "none") redrawInput()
			})
		}
		return work.finally(() => {
			busyCount--
			if (busyCount <= 0) {
				busyCount = 0
				stopSpin?.()
				stopSpin = undefined
				redrawInput()
			}
		})
	}

	// --- statusline: one borderless strip of clickable commands -------------------
	const statusBar = createStatusBar(renderer)
	root.add(statusBar.node)

	/** The tail of a line being typed, so a long one scrolls and the cursor stays in view. */
	function typedTail(text: string, lead: string): string {
		const room = inputLine.width - lead.length - 1
		return room > 1 && text.length > room ? `…${text.slice(1 - room)}` : text
	}

	/** Echo a warning or error under the office canvas for a few seconds. */
	function showNotice(text: string, level: "warn" | "error"): void {
		notice = { text, level }
		clearTimeout(noticeTimer)
		noticeTimer = setTimeout(() => {
			notice = undefined
			noticeTimer = undefined
			redrawInput()
		}, NOTICE_MS)
		redrawInput()
	}

	function redrawInput(): void {
		const prompt = fg(ACCENT)
		const hint = fg(FG_DIM)
		if (mode === "rename" || mode === "prompt") {
			const lead = mode === "rename" ? "rename › " : `prompt ${promptTarget} › `
			inputLine.content = new StyledText([
				prompt(lead),
				fg(FG)(`${typedTail(buffer, lead)}▏`),
				hint(
					mode === "rename" ? "   (Enter saves · Esc cancels)" : "   (Enter sends · Esc cancels)",
				),
			])
			return
		}
		if (mode === "confirmDelete") {
			inputLine.content = new StyledText([
				prompt(`delete "${pendingDelete}"? › `),
				bold(prompt("y / n")),
				hint("   (Esc cancels)"),
			])
			return
		}
		if (mode === "confirmKill") {
			inputLine.content = new StyledText([
				prompt(`dismiss "${pendingKill}"? › `),
				bold(prompt("y / n")),
				hint("   (ends its shell for good · Esc cancels)"),
			])
			return
		}
		// a warning (say, the choice could not be saved) takes the line from the key hints for its few seconds
		if (mode === "stations" && !notice) {
			inputLine.content = new StyledText([
				prompt("stations › "),
				fg(FG)("↑/↓ choose · Space switches one on or off"),
				hint("   (Esc closes)"),
			])
			return
		}
		if (busyCount > 0) {
			inputLine.content = new StyledText([fg(FG_MUTED)(`${spinFrame} ${busyLabel}…`)])
			return
		}
		if (view === "office" && notice) {
			const ink = notice.level === "error" ? DANGER : WARN
			inputLine.content = new StyledText([fg(ink)(`› ${notice.text}`)])
			return
		}
		inputLine.content = ""
	}

	// --- sidebar refresh ------------------------------------------------------------
	function refreshAll(): void {
		sidebar.refresh()
		renderHeader()
		syncContent()
	}

	let renderTimer: ReturnType<typeof setTimeout> | undefined
	function scheduleRender(): void {
		if (renderTimer) return
		renderTimer = setTimeout(() => {
			renderTimer = undefined
			refreshAll()
		}, 50)
	}

	// --- responsive layout ---------------------------------------------------
	// People resize the command window; keep the layout legible at any size.
	// Wide: sidebar beside the main area. Narrow: stacked above it. Tight heights
	// drop padding, then the wordmark, then the statusline (its keys keep working).

	// Where the sidebar slides from and to when the office replaces it: its size along that axis
	// (width beside the main area, height above it) and the main area's left margin.
	let slide = { stacked: false, full: SIDEBAR_WIDE, margin: 2 }
	// The padding the activity view keeps around everything.
	let activityPad = 1
	let compactBar: boolean | undefined
	/** The statusline takes short labels when the window is too narrow for the current view's commands. */
	function fitBar(width: number): void {
		const compact = width < (view === "office" ? OFFICE_COMPACT_BAR_COLS : COMPACT_BAR_COLS)
		if (compact === compactBar) return
		compactBar = compact
		statusBar.setCompact(compact)
	}
	function applyLayout(width: number, height: number): void {
		const narrow = width < NARROW_COLS
		const tight = height < 14 || width < 40
		const pad = tight ? 0 : 1
		activityPad = pad
		// The office has no sidebar and no padding: the room takes the whole window.
		const inOffice = view === "office"
		root.padding = inOffice ? 0 : pad
		body.flexDirection = narrow ? "column" : "row"

		let sidebarWidth: number | "100%"
		let sidebarHeight: number | "auto"
		if (narrow) {
			sidebarWidth = "100%"
			sidebarHeight = Math.max(7, Math.floor(height * 0.35))
			slide = { stacked: true, full: sidebarHeight, margin: 0 }
			main.marginLeft = 0
			main.marginTop = inOffice ? 0 : 1
		} else {
			sidebarWidth = width < WIDE_COLS ? SIDEBAR_MEDIUM : SIDEBAR_WIDE
			sidebarHeight = "auto"
			slide = { stacked: false, full: sidebarWidth, margin: 2 }
			main.marginLeft = inOffice ? 0 : 2
			main.marginTop = 0
		}

		// The sidebar picks its wordmark cut from the columns it ends up with.
		sidebar.setLayout({
			width: sidebarWidth,
			height: sidebarHeight,
			columns: typeof sidebarWidth === "number" ? sidebarWidth : width - 2 * pad,
			wordmark: height >= LOGO_MIN_ROWS,
		})
		sidebar.node.visible = !inOffice
		header.paddingX = inOffice ? OFFICE_GUTTER : 0

		tabs.visible = width >= TABS_MIN_COLS
		statusBar.node.visible = height >= 12
		fitBar(width)
	}

	let resizeLogTimer: ReturnType<typeof setTimeout> | undefined
	renderer.on("resize", (width: number, height: number) => {
		applyLayout(width, height)
		clearTimeout(resizeLogTimer)
		resizeLogTimer = setTimeout(() => {
			resizeLogTimer = undefined
			appendEvent(`resized to ${renderer.terminalWidth}×${renderer.terminalHeight}`)
		}, 400)
	})

	// --- actions (shared by the keys and the clickable statusline commands) ----
	function resetMode(): void {
		mode = "none"
		buffer = ""
		redrawInput()
	}

	async function doNew(seed?: PaneSeed): Promise<void> {
		appendUser("new session")
		// newSession() closes any current session first (single atomic action).
		await busy("new session", orchestrator.newSession(seed))
			.then(() => sidebar.playSweep())
			.catch(() => {})
	}

	async function doAdd(): Promise<void> {
		appendUser("add pane")
		await busy("adding pane", orchestrator.addPane()).catch(() => {})
	}

	async function doOpen(id: string): Promise<void> {
		const trimmed = id.trim()
		resetMode()
		if (!trimmed) return
		appendUser(`open ${trimmed}`)
		// openSession() is the single shared restore action: it closes whatever's
		// open and restores the requested session in one step.
		await busy("opening session", orchestrator.openSession(trimmed))
			.then(() => sidebar.playSweep())
			.catch(() => {})
	}

	/** Open the highlighted session. */
	function openSelected(): void {
		const id = sidebar.selected()
		if (id) void doOpen(id)
		else appendUser("no session selected", "warn")
	}

	/** Stage a delete: hold the id and switch to a y/n confirmation prompt. */
	function armDelete(id: string): void {
		const trimmed = id.trim()
		if (!trimmed) {
			resetMode()
			return
		}
		pendingDelete = trimmed
		mode = "confirmDelete"
		buffer = ""
		redrawInput()
	}

	/** Stage the deletion of the highlighted session. */
	function deleteSelected(): void {
		const id = sidebar.selected()
		if (!id) {
			appendUser("no session selected", "warn")
			return
		}
		statusBar.flash("d")
		armDelete(id)
	}

	async function doDelete(id: string): Promise<void> {
		const trimmed = id.trim()
		resetMode()
		if (!trimmed) return
		appendUser(`delete ${trimmed}`)
		await busy("deleting", orchestrator.deleteSavedSession(trimmed)).catch(() => {})
	}

	function enterRename(): void {
		if (!orchestrator.hasSession) {
			appendUser("no session to rename", "warn")
			return
		}
		statusBar.flash("r")
		mode = "rename"
		buffer = ""
		redrawInput()
	}

	function doRename(title: string): void {
		const trimmed = title.trim()
		resetMode()
		if (!trimmed) return
		appendUser(`rename → "${trimmed}"`)
		orchestrator.renameSession(trimmed)
	}

	function doClose(): void {
		if (!orchestrator.hasSession) {
			appendUser("no session open", "warn")
			return
		}
		appendUser("close session")
		void busy("closing session", orchestrator.closeSessionAction()).catch(() => {})
	}

	// --- the office ------------------------------------------------------------------
	/** Panes the office showed last time, so the ones whose agent quit can walk out. */
	let officeShown = new Set<string>()
	/** The station library as the office loaded it: what the picker lists and what the room shows. */
	let library: LibraryEntry[] = []
	/** The station the picker's cursor is on. */
	let pickerCursor = 0

	/** What the office shows: one character per pane with a coding agent running in it. */
	function officeInputs(): ActorInput[] {
		const inputs: ActorInput[] = []
		for (const p of orchestrator.paneList) {
			if (agentOf(p) === undefined) continue
			const reported = agentStatus.get(p.id)
			inputs.push({
				id: p.id,
				color: p.color,
				activity: activity.get(p.id),
				status: reported?.status,
				task: reported?.task,
			})
		}
		return inputs
	}

	function syncOffice(): void {
		if (view !== "office") return
		const inputs = officeInputs()
		const shown = new Set(inputs.map((i) => i.id))
		// an agent that quit while its pane lives on leaves through the door, not in a blink
		for (const id of officeShown) {
			if (!shown.has(id) && orchestrator.paneList.some((p) => p.id === id)) office.leave(id)
		}
		officeShown = shown
		office.sync(inputs)
	}

	/** Slide the sidebar (and the margin beside it) between shown (0) and gone (1). */
	function slideSidebar(gone: number): void {
		const keep = 1 - gone
		const size = Math.round(slide.full * keep)
		if (slide.stacked) sidebar.node.height = size
		else sidebar.node.width = size
		main.marginLeft = Math.round(slide.margin * keep)
		sidebar.node.visible = gone < 1
	}

	function fadeContent(opacity: number): void {
		hero.node.opacity = opacity
		log.node.opacity = opacity
	}

	function enterOffice(): void {
		if (!orchestrator.hasSession) {
			appendUser("open a session to enter the office", "warn")
			return
		}
		transitioning = true
		view = "office"
		renderTabs()
		const loaded = loadLibrary(join(ordoDir(), "office.json"))
		library = loaded.entries
		if (loaded.warning) appendLog(loaded.warning, "warn")
		office.show(enabledStations(library), loaded.pairPrompt)
		officeShown = new Set()
		syncOffice()
		office.setReveal(0)
		root.padding = 0
		header.paddingX = OFFICE_GUTTER
		// what the sidebar holds is clipped to it while it slides away
		sidebar.node.overflow = "hidden"
		animateOnce(
			(t) => {
				try {
					slideSidebar(Math.min(1, t / 0.6))
					fadeContent(1 - Math.min(1, t / 0.35))
					office.node.visible = t >= 0.35
					office.setReveal(Math.max(0, (t - 0.35) / 0.65))
				} catch {}
			},
			{
				duration: ENTER_MS,
				ease: "inOutSine",
				onDone: () => {
					transitioning = false
					statusBar.setCommands(officeCommands)
					fitBar(renderer.terminalWidth)
					syncOffice()
					// the session may have ended while the room was dissolving in
					if (!orchestrator.hasSession) setView("activity")
				},
			},
		)
	}

	function leaveOffice(): void {
		// the picker belongs to the office: its keys must not outlive it
		closePicker()
		transitioning = true
		view = "activity"
		renderTabs()
		animateOnce(
			(t) => {
				try {
					office.setReveal(1 - Math.min(1, t / 0.5))
					// once the room has dissolved, the content under it fades back in
					office.node.visible = t < 0.5
					if (t >= 0.4) {
						root.padding = activityPad
						header.paddingX = 0
						slideSidebar(1 - Math.min(1, (t - 0.4) / 0.6))
					}
					fadeContent(Math.max(0, (t - 0.5) / 0.5))
				} catch {}
			},
			{
				duration: EXIT_MS,
				ease: "inOutSine",
				onDone: () => {
					office.hide()
					office.node.visible = false
					sidebar.node.overflow = "visible"
					applyLayout(renderer.terminalWidth, renderer.terminalHeight)
					transitioning = false
					statusBar.setCommands(activityCommands)
					syncContent()
				},
			},
		)
	}

	/** Switch the main area between the activity log and the office. */
	function setView(next: View): void {
		if (transitioning || next === view) return
		if (next === "office") enterOffice()
		else leaveOffice()
	}

	// --- the station picker ----------------------------------------------------------
	function openPicker(): void {
		pickerCursor = Math.min(pickerCursor, Math.max(0, library.length - 1))
		office.showPicker(library, pickerCursor)
		redrawInput()
	}

	/** Put the picker away: by its key (the reducer has left its mode already) or by a click beside it. */
	function closePicker(): void {
		if (mode === "stations") {
			mode = "none"
			buffer = ""
		}
		office.hidePicker()
		redrawInput()
	}

	function movePicker(delta: number): void {
		if (library.length === 0) return
		pickerCursor = (pickerCursor + delta + library.length) % library.length
		office.showPicker(library, pickerCursor)
	}

	/** Switch a station on or off: the room re-lays out at once and the choice goes to office.json. */
	function toggleStation(index: number): void {
		const entry = library[index]
		if (!entry) return
		const enabled = !entry.enabled
		pickerCursor = index
		library = library.map((e, i) => (i === index ? { ...e, enabled } : e))
		office.setStations(enabledStations(library))
		office.showPicker(library, pickerCursor)
		appendUser(`station ${entry.station.label} ${enabled ? "on" : "off"}`)
		try {
			saveStationToggles(join(ordoDir(), "office.json"), { [entry.station.id]: enabled })
		} catch (err) {
			// the room keeps the change for this visit even when the file would not take it
			appendLog(`could not save the station choice to office.json: ${errMessage(err)}`, "warn")
		}
	}

	function handlePicker(event: PickerEvent): void {
		if (event.type === "close") closePicker()
		else toggleStation(event.index)
	}

	/** Stage a dismissal: hold the pane and switch to a y/n confirmation prompt. */
	function armKill(id: string): void {
		pendingKill = id
		mode = "confirmKill"
		buffer = ""
		statusBar.flash("x")
		redrawInput()
	}

	/** Start typing a prompt for one pane's CLI. */
	function beginPrompt(id: string): void {
		promptTarget = id
		mode = "prompt"
		buffer = ""
		statusBar.flash("p")
		redrawInput()
	}

	function doInterrupt(id: string): void {
		appendUser(`interrupt ${id}`)
		void orchestrator.interruptPane(id)
	}

	function doPrompt(id: string, text: string, label = `prompt ${id}`): void {
		appendUser(label)
		void orchestrator.promptPane(id, text)
	}

	function doKill(id: string): void {
		appendUser(`dismiss ${id}`)
		office.leave(id)
		void busy("dismissing", orchestrator.killPane(id)).catch(() => {})
	}

	/** Carry out what the user did in the office (a drop, a double click, a station key). */
	function handleOfficeEffect(effect: OfficeEffect | null): void {
		if (!effect) return
		// a prompt or a confirmation in progress would be lost
		if ((effect.type === "dismiss" || effect.type === "ask") && mode !== "none") {
			appendUser("finish the current input first (Esc cancels it)", "warn")
			return
		}
		switch (effect.type) {
			case "dismiss":
				armKill(effect.pane)
				break
			case "ask":
				beginPrompt(effect.pane)
				break
			case "interrupt":
				doInterrupt(effect.pane)
				break
			case "prompt":
				doPrompt(effect.pane, effect.text, `${effect.station} → ${effect.pane}`)
				break
			case "focus":
				orchestrator.focusPane(effect.pane)
				break
			case "board":
				office.toggleBoard()
				break
			case "refuse":
				appendUser(effect.message, "warn")
				break
		}
	}

	/** Run a key through the reducer as if it had been pressed: the clickable chips share the keys' behaviour. */
	function press(key: KeyLike): void {
		applyInput(handleKey(snapshot(), key))
	}

	const activityCommands: StatusCommand[] = [
		{ id: "n", key: "n", label: "new", onClick: () => void doNew() },
		{ id: "a", key: "a", label: "add pane", short: "add", onClick: () => void doAdd() },
		{ id: "open", key: "↵", label: "open", onClick: openSelected },
		{ id: "c", key: "c", label: "close", onClick: doClose },
		{ id: "r", key: "r", label: "rename", short: "ren", onClick: enterRename },
		{ id: "d", key: "d", label: "delete", short: "del", onClick: deleteSelected },
		{ id: "o", key: "o", label: "office", onClick: () => setView("office") },
		{
			id: "v",
			key: "v",
			label: "verbose",
			short: "all",
			onClick: () => {
				statusBar.flash("v")
				toggleVerbose()
			},
		},
		{ id: "q", key: "q", label: "quit", onClick: () => void shutdown() },
	]

	const officeCommands: StatusCommand[] = [
		{
			id: "select",
			key: "←→",
			label: "select",
			short: "sel",
			onClick: () => press({ name: "right" }),
		},
		{ id: "focus", key: "↵", label: "focus", onClick: () => press({ name: "return" }) },
		{
			id: "station",
			key: "1-9",
			label: "station",
			short: "go",
			onClick: () =>
				appendUser("select an agent (←/→ or click), then press 1-9 — or drag it onto a station"),
		},
		{ id: "p", key: "p", label: "prompt", short: "ask", onClick: () => press({ sequence: "p" }) },
		{
			id: "i",
			key: "i",
			label: "interrupt",
			short: "stop",
			onClick: () => press({ sequence: "i" }),
		},
		{ id: "x", key: "x", label: "dismiss", short: "end", onClick: () => press({ sequence: "x" }) },
		{ id: "b", key: "b", label: "board", onClick: () => press({ sequence: "b" }) },
		{
			id: "s",
			key: "s",
			label: "stations",
			short: "stn",
			onClick: () => press({ sequence: "s" }),
		},
		{ id: "a", key: "a", label: "add pane", short: "add", onClick: () => press({ sequence: "a" }) },
		{ id: "o", key: "o", label: "back", onClick: () => press({ sequence: "o" }) },
		{ id: "q", key: "q", label: "quit", onClick: () => press({ sequence: "q" }) },
	]

	statusBar.setCommands(activityCommands)

	orchestrator.on((e) => {
		if (e.type === "panes-changed") {
			appendEvent("panes changed")
			const ids = new Set(orchestrator.paneList.map((p) => p.id))
			for (const id of [...agentStatus.keys()]) if (!ids.has(id)) agentStatus.delete(id)
			for (const id of [...activity.keys()]) if (!ids.has(id)) activity.delete(id)
			scheduleRender()
			redrawInput()
			sidebar.syncLiveSweep()
			syncOffice()
			// the session ended while the office was showing
			if (view === "office" && !orchestrator.hasSession) setView("activity")
		} else if (e.type === "log") {
			// Every orchestrator event lands in the log store.
			appendLog(e.message, e.level)
		} else if (e.type === "message") {
			appendEntry({
				ts: Date.now(),
				kind: "message",
				level: "info",
				text: e.text,
				from: e.from,
				to: e.to,
				color: e.color,
			})
			if (view === "office") office.message(e.from, e.to)
		} else if (e.type === "status") {
			agentStatus.set(e.pane, { status: e.status, task: e.task })
			appendEntry({
				ts: Date.now(),
				kind: "status",
				level: "info",
				text: e.status,
				pane: e.pane,
				task: e.task,
				color: e.color,
			})
			// The sidebar shows each live pane's latest status after its name. Status
			// events don't touch the session file, so repaint the live row directly.
			sidebar.repaintLive()
			syncOffice()
		} else if (e.type === "activity") {
			activity.set(e.pane, e.activity)
			sidebar.repaintLive()
			syncOffice()
		}
	})

	await orchestrator.start()
	// Name the command window's WT tab (OSC 0), before the renderer owns stdout.
	try {
		process.stdout.write("\x1b]0;ordo\x07")
	} catch {}

	let shuttingDown = false
	let refresh: ReturnType<typeof setInterval> | undefined
	async function shutdown(): Promise<void> {
		if (shuttingDown) return
		shuttingDown = true
		clearInterval(refresh)
		clearTimeout(renderTimer)
		clearTimeout(resizeLogTimer)
		clearTimeout(noticeTimer)
		stopSpin?.()
		sidebar.dispose()
		try {
			await orchestrator.shutdown()
		} catch {}
		try {
			renderer.destroy()
		} catch {}
		process.exit(0)
	}

	// Close everything when this (command) window goes away by any route — Ctrl+C,
	// a kill signal, or the window's X (which Windows surfaces as a console-close
	// signal). orchestrator.shutdown() detaches panes and releases the title model;
	// the shells stay alive in the daemon. The "exit" hook is a sync last resort.
	for (const sig of ["SIGINT", "SIGTERM", "SIGHUP", "SIGBREAK"] as const) {
		try {
			process.on(sig, () => void shutdown())
		} catch {
			// not all signals exist on every platform; ignore
		}
	}
	process.on("uncaughtException", (err) => {
		logLauncherError(err)
		void shutdown()
	})
	// A stray rejection is recorded but must not close the command center (and with
	// it every pane window).
	process.on("unhandledRejection", (err) => {
		logLauncherError(err)
	})
	process.on("exit", () => {
		try {
			orchestrator.stop()
		} catch {}
		try {
			process.stdout.write("\x1b[?1049l\x1b[?25h\x1b[?1002l\x1b[?1003l\x1b[0m")
		} catch {}
		try {
			;(process.stdin as NodeJS.ReadStream).setRawMode?.(false)
		} catch {}
	})

	const snapshot = (): InputState => ({
		mode,
		buffer,
		pendingDelete,
		pendingKill,
		promptTarget,
		hasSession: orchestrator.hasSession,
		view,
		selectedSession: sidebar.selected(),
		// The activity view has no pane selection; the office does.
		selectedPane: view === "office" ? office.selected() : "",
	})

	function dispatch(action: InputAction): void {
		switch (action.type) {
			case "shutdown":
				void shutdown()
				break
			case "scroll":
				log.scrollBy(action.by)
				break
			case "selectSession":
				sidebar.move(action.delta)
				break
			case "view":
				statusBar.flash("o")
				setView(action.view)
				break
			case "focusNext":
				appendUser("focus → next pane")
				orchestrator.focusNext()
				break
			case "focusPrev":
				appendUser("focus → previous pane")
				orchestrator.focusPrev()
				break
			case "new":
				statusBar.flash("n")
				void doNew()
				break
			case "add":
				statusBar.flash("a")
				void doAdd()
				break
			case "close":
				statusBar.flash("c")
				doClose()
				break
			case "toggleLog":
				statusBar.flash("v")
				toggleVerbose()
				break
			case "open":
				statusBar.flash("open")
				void doOpen(action.id)
				break
			case "delete":
				void doDelete(action.id)
				break
			case "rename":
				doRename(action.title)
				break
			case "selectPane":
				office.selectStep(action.delta)
				break
			case "focusPane":
				statusBar.flash("focus")
				orchestrator.focusPane(action.id)
				break
			case "station":
				statusBar.flash("station")
				handleOfficeEffect(office.station(action.index))
				break
			case "interruptPane":
				statusBar.flash("i")
				doInterrupt(action.id)
				break
			case "promptPane":
				redrawInput()
				doPrompt(action.id, action.text.trim())
				break
			case "killPane":
				redrawInput()
				doKill(action.id)
				break
			case "toggleBoard":
				statusBar.flash("b")
				office.toggleBoard()
				break
			case "openStations":
				openPicker()
				break
			case "closeStations":
				closePicker()
				break
			case "stationCursor":
				movePicker(action.delta)
				break
			case "stationToggle":
				toggleStation(pickerCursor)
				break
			case "status":
				appendUser(action.message, "warn")
				break
			case "redraw":
				redrawInput()
				break
			case "none":
				break
		}
	}

	function applyInput(result: InputResult): void {
		const entering = result.state.mode !== "none" && mode === "none"
		mode = result.state.mode
		buffer = result.state.buffer
		pendingDelete = result.state.pendingDelete
		pendingKill = result.state.pendingKill
		promptTarget = result.state.promptTarget
		if (entering) statusBar.flash(MODE_FLASH[mode] ?? "")
		dispatch(result.action)
	}

	renderer.keyInput.on("keypress", (key: KeyEvent) => applyInput(handleKey(snapshot(), key)))
	renderer.keyInput.on("paste", (e: PasteEvent) =>
		applyInput(handlePaste(snapshot(), decodePasteBytes(e.bytes))),
	)

	applyLayout(renderer.terminalWidth, renderer.terminalHeight)
	renderTabs()
	refreshAll()
	redrawInput()
	renderer.start()
	sidebar.playIntro()

	// Keep relative times current and pick up the live session's continuous saves.
	refresh = setInterval(refreshAll, 2000)

	// restore opens that session at its saved geometry, new starts a fresh one.
	// Otherwise this window stays a launcher — size its (session-less) command
	// window to the default so it looks right.
	if (launch.kind === "restore") void orchestrator.openSession(launch.name).catch(() => {})
	else if (launch.kind === "new") void doNew(launch.seed)
	else orchestrator.sizeCenter()
}
