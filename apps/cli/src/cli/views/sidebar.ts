import { statSync } from "node:fs"
import { join } from "node:path"
import {
	BoxRenderable,
	bold,
	type CliRenderer,
	fg,
	type MouseEvent,
	ScrollBoxRenderable,
	StyledText,
	TextRenderable,
} from "@opentui/core"
import type { AgentActivity } from "../../app/activity"
import { listSessionNames, loadSession, type SessionState, sessionsDir } from "../../core/session"
import { sweepLoop } from "../anim"
import { relativeTime } from "../format"
import { wordmarkCols } from "../logo"
import { sessionChunks } from "../styled"
import { ACCENT, FG_DIM, mixHex, SURFACE, SURFACE_HI } from "../theme"
import { createLogo } from "./brand"

interface LoadedSession {
	state: SessionState
	mtimeMs: number
}

/** Parse saved sessions, re-reading only files whose mtime changed since last call. */
function makeSessionLoader() {
	const cache = new Map<string, { mtimeMs: number; state: SessionState }>()
	return (): LoadedSession[] => {
		const dir = sessionsDir()
		const names = listSessionNames()
		const present = new Set(names)
		for (const key of [...cache.keys()]) if (!present.has(key)) cache.delete(key)
		const out: LoadedSession[] = []
		for (const name of names) {
			let mtimeMs: number
			try {
				mtimeMs = statSync(join(dir, `${name}.json`)).mtimeMs
			} catch {
				continue
			}
			const hit = cache.get(name)
			if (hit && hit.mtimeMs === mtimeMs) {
				out.push({ state: hit.state, mtimeMs })
				continue
			}
			const state = loadSession(name)
			if (!state) continue
			cache.set(name, { mtimeMs, state })
			out.push({ state, mtimeMs })
		}
		return out.sort((a, b) => (b.state.updatedAt ?? "").localeCompare(a.state.updatedAt ?? ""))
	}
}

/** Terminal columns of the live heading's sweep: it travels this far, then rests. */
const LIVE_SWEEP_SPAN = 24
/** The sweep starts and ends this far outside the heading. */
const SWEEP_MARGIN = 3
/** One sweep loop; the light pass takes the first PASS fraction of it. */
const SWEEP_PERIOD_MS = 5000
const SWEEP_PASS = 0.24
/** MouseButton.RIGHT */
const RIGHT_BUTTON = 2
/** The wordmark's two cuts (rows): the tall one needs 32 inner columns, the short one 26. */
const WORDMARK_ROWS_TALL = 6
const WORDMARK_ROWS_SHORT = 5
/** Padding of the sidebar, per side. */
const PAD_X = 1
const PAD_Y = 1
/** Rows the sidebar keeps besides the wordmark and its list: the label row, its gap, the gap under the wordmark. */
const LABEL_ROWS = 3
/** A short sidebar shows the wordmark only if the sessions list keeps at least this many rows. */
const LIST_MIN_ROWS = 4

export interface SidebarDeps {
	/** Id of the open session ("" when none). */
	liveId: () => string
	/** What a pane's agent is doing now (undefined until known). */
	activity: (pane: string) => AgentActivity | undefined
	/** Latest agent-reported status per pane. */
	statuses: Map<string, { status: string; task?: string }>
	/** A session row was left-clicked. */
	onOpen: (id: string) => void
	/** A session row was right-clicked. */
	onDelete: (id: string) => void
	/** The saved sessions could not be listed. */
	onError: () => void
}

export interface SidebarLayout {
	width: number | "100%"
	height: number | "auto"
	/** Columns the sidebar occupies once laid out (`width` itself when it is a number). */
	columns: number
	/** Whether the terminal is tall enough to spend rows on the wordmark. */
	wordmark: boolean
}

export interface Sidebar {
	node: BoxRenderable
	setLayout(layout: SidebarLayout): void
	/** Reload the saved sessions and bring the rows up to date (cheap when nothing changed). */
	refresh(): void
	/** Repaint the live session's row (its panes' activity or status changed). */
	repaintLive(): void
	/** Start or stop the looping heading sweep to match whether a session is open. */
	syncLiveSweep(): void
	/** Id of the highlighted session ("" = none). */
	selected(): string
	/** Move the highlight by `delta` rows (clamped) and scroll it into view. */
	move(delta: number): void
	/** Launch animation of the wordmark. */
	playIntro(): void
	/** Short light pass across the wordmark, for big session actions. */
	playSweep(): void
	dispose(): void
}

interface Row {
	box: BoxRenderable
	text: TextRenderable
	state: SessionState
	mtimeMs: number
	rel: string
}

/**
 * The sessions sidebar: the wordmark, a count, and a scrollable list of saved sessions.
 * One row is highlighted (arrows move it, a click opens its session); the open session
 * carries a live marker and a sweeping heading.
 */
export function createSidebar(renderer: CliRenderer, deps: SidebarDeps): Sidebar {
	const node = new BoxRenderable(renderer, {
		id: "sidebar",
		flexDirection: "column",
		backgroundColor: SURFACE,
		paddingX: PAD_X,
		paddingY: PAD_Y,
		width: 34,
		flexShrink: 0,
	})

	const brand = new BoxRenderable(renderer, { id: "brand", flexShrink: 0, marginBottom: 1 })
	node.add(brand)
	const logo = createLogo(renderer, {
		kind: "wordmark",
		cols: wordmarkCols(WORDMARK_ROWS_TALL),
		rows: WORDMARK_ROWS_TALL,
		bg: SURFACE,
		id: "brand-logo",
	})
	brand.add(logo.node)

	const label = new BoxRenderable(renderer, {
		id: "sessionsLabel",
		flexDirection: "row",
		justifyContent: "space-between",
		flexShrink: 0,
		height: 1,
		marginBottom: 1,
	})
	node.add(label)
	label.add(
		new TextRenderable(renderer, {
			id: "sessionsTitle",
			content: new StyledText([bold(fg(FG_DIM)("SESSIONS"))]),
			selectable: false,
		}),
	)
	const count = new TextRenderable(renderer, {
		id: "sessionsCount",
		content: "",
		selectable: false,
	})
	label.add(count)

	// Scrolls (wheel, selection) when there are more sessions than fit.
	const scroll = new ScrollBoxRenderable(renderer, {
		id: "sessionsScroll",
		flexGrow: 1,
		scrollY: true,
		scrollX: false,
		verticalScrollbarOptions: {
			showArrows: false,
			trackOptions: { foregroundColor: ACCENT, backgroundColor: SURFACE_HI },
		},
	})
	// A click must not hand the keys to the box: the global handler owns them.
	scroll.focusable = false
	node.add(scroll)
	// A container we refill with one clickable row per saved session.
	const list = new BoxRenderable(renderer, { id: "listBox", flexDirection: "column" })
	scroll.add(list)

	const loadSessions = makeSessionLoader()
	const rows = new Map<string, Row>()
	let order: string[] = []
	let signature = ""
	let countLabel = ""
	let loaded = false
	let lastLive = ""
	let selectedId = ""
	let hoveredId = ""

	// The live session is marked by a light band sweeping across its heading,
	// looping for as long as a session is open — the same pass the logo plays.
	let liveSweep: number | null = null
	let stopLiveSweep: (() => void) | undefined

	function fillOf(id: string): string {
		if (id === selectedId) return SURFACE_HI
		return id === hoveredId ? mixHex(SURFACE, SURFACE_HI, 0.5) : SURFACE
	}

	function paintFill(id: string): void {
		const row = rows.get(id)
		if (row) row.box.backgroundColor = fillOf(id)
	}

	function paintText(id: string): void {
		const row = rows.get(id)
		if (!row) return
		const live = id === deps.liveId()
		row.text.content = new StyledText(
			sessionChunks(row.state, {
				live,
				sweep: live ? liveSweep : null,
				activity: deps.activity,
				statuses: deps.statuses,
			}),
		)
	}

	/**
	 * Scroll a row into view. A row at least as tall as the list can't be placed "nearest", so
	 * it is lined up by its heading instead.
	 */
	function reveal(id: string): void {
		const box = rows.get(id)?.box
		if (box)
			scroll.scrollChildIntoView(box, { align: box.height >= scroll.height ? "start" : "nearest" })
	}

	function select(id: string): void {
		if (id === selectedId) return
		const previous = selectedId
		selectedId = id
		paintFill(previous)
		paintFill(id)
		reveal(id)
	}

	function hover(id: string): void {
		if (id === hoveredId) return
		const previous = hoveredId
		hoveredId = id
		paintFill(previous)
		paintFill(id)
	}

	/** The pointer left a row's renderable: it left the row only if it is outside the row's box. */
	function unhover(id: string, event: MouseEvent): void {
		const box = rows.get(id)?.box
		if (!box || hoveredId !== id) return
		const inside =
			event.x >= box.x &&
			event.x < box.x + box.width &&
			event.y >= box.y &&
			event.y < box.y + box.height
		if (!inside) hover("")
	}

	function buildRow(s: LoadedSession): void {
		const id = s.state.id
		const box = new BoxRenderable(renderer, {
			id: `row-${id}`,
			flexDirection: "column",
			flexShrink: 0,
			paddingLeft: 1,
			marginBottom: 1,
			backgroundColor: fillOf(id),
			// Left-click opens a session; right-click stages its deletion.
			onMouseDown: (event) => {
				select(id)
				if (event.button === RIGHT_BUTTON) deps.onDelete(id)
				else deps.onOpen(id)
			},
			onMouseOver: () => hover(id),
			onMouseOut: (event) => unhover(id, event),
		})
		// One logical line per terminal row: a long title or label is cut with an ellipsis.
		const text = new TextRenderable(renderer, {
			id: `rowtxt-${id}`,
			content: "",
			wrapMode: "none",
			truncate: true,
			selectable: false,
		})
		box.add(text)
		list.add(box)
		rows.set(id, {
			box,
			text,
			state: s.state,
			mtimeMs: s.mtimeMs,
			rel: relativeTime(s.state.updatedAt),
		})
		paintText(id)
	}

	/** Where the highlight goes after a reload: keep it, else the live session on the first load, else the first row. */
	function nextSelection(ids: string[], live: string): string {
		if (live && live !== lastLive && ids.includes(live)) return live
		if (ids.includes(selectedId)) return selectedId
		return !loaded && ids.includes(live) ? live : (ids[0] ?? "")
	}

	function refresh(): void {
		try {
			const sessions = loadSessions()
			const live = deps.liveId()
			order = sessions.map((s) => s.state.id)
			const nextCount = String(sessions.length)
			if (nextCount !== countLabel) {
				countLabel = nextCount
				count.content = new StyledText([fg(FG_DIM)(nextCount)])
			}
			const selection = nextSelection(order, live)
			lastLive = live
			loaded = true

			const nextSignature = order.map((id) => `${id}:${id === live ? 1 : 0}`).join("|")
			// Same set of rows → refresh only rows whose file changed or whose relative
			// time rolled over, without destroying and rebuilding every renderable.
			if (nextSignature === signature && rows.size > 0) {
				for (const s of sessions) {
					const row = rows.get(s.state.id)
					if (!row) continue
					const rel = relativeTime(s.state.updatedAt)
					row.state = s.state
					if (row.mtimeMs === s.mtimeMs && row.rel === rel) continue
					row.mtimeMs = s.mtimeMs
					row.rel = rel
					paintText(s.state.id)
				}
				select(selection)
				return
			}
			signature = nextSignature

			const savedScroll = scroll.scrollTop
			for (const child of [...list.getChildren()]) child.destroy()
			rows.clear()
			hoveredId = ""
			selectedId = selection

			if (sessions.length === 0) {
				list.add(
					new TextRenderable(renderer, {
						id: "empty",
						content: new StyledText([
							fg(FG_DIM)(live ? "starting…" : "no saved sessions — press n"),
						]),
						selectable: false,
					}),
				)
				return
			}
			for (const s of sessions) buildRow(s)
			scroll.scrollTop = savedScroll
			reveal(selection)
		} catch {
			deps.onError()
		}
	}

	return {
		node,
		setLayout({ width, height, columns, wordmark }) {
			node.width = width
			node.height = height
			// The largest cut that fits the inner width — and, in a short stacked sidebar, that
			// still leaves the list a few rows.
			const inner = columns - 2 * PAD_X
			let rows = 0
			if (wordmark) {
				if (inner >= wordmarkCols(WORDMARK_ROWS_TALL)) rows = WORDMARK_ROWS_TALL
				else if (inner >= wordmarkCols(WORDMARK_ROWS_SHORT)) rows = WORDMARK_ROWS_SHORT
			}
			if (typeof height === "number" && height < 2 * PAD_Y + LABEL_ROWS + rows + LIST_MIN_ROWS) {
				rows = 0
			}
			brand.visible = rows > 0
			if (rows > 0) logo.resize(wordmarkCols(rows), rows)
		},
		refresh,
		repaintLive() {
			try {
				paintText(deps.liveId())
			} catch {}
		},
		syncLiveSweep() {
			if (deps.liveId() !== "" && !stopLiveSweep) {
				stopLiveSweep = sweepLoop((t) => {
					const next =
						t < SWEEP_PASS
							? -SWEEP_MARGIN + (t / SWEEP_PASS) * (LIVE_SWEEP_SPAN + 2 * SWEEP_MARGIN)
							: null
					if (next === null && liveSweep === null) return
					liveSweep = next
					try {
						paintText(deps.liveId())
					} catch {}
				}, SWEEP_PERIOD_MS)
			} else if (deps.liveId() === "" && stopLiveSweep) {
				stopLiveSweep()
				stopLiveSweep = undefined
				liveSweep = null
			}
		},
		selected: () => selectedId,
		move(delta) {
			if (order.length === 0) return
			const at = order.indexOf(selectedId)
			select(order[Math.max(0, Math.min(order.length - 1, at + delta))] ?? "")
		},
		playIntro: () => logo.intro(),
		playSweep: () => logo.sweep(),
		dispose() {
			stopLiveSweep?.()
			stopLiveSweep = undefined
		},
	}
}
