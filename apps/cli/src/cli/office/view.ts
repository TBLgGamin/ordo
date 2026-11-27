/**
 * The office view: an OpenTUI wrapper around the pure office core. It owns the canvas renderable,
 * the frame loop that steps and paints the scene, the mouse mapping (terminal cell → logical
 * pixel), the inspector row and the two overlays (the todo board and the station picker).
 * Everything that decides *what happens* lives in scene.ts and pointer.ts; this file only feeds
 * them input and shows the result.
 */

import {
	BoxRenderable,
	bold,
	type CliRenderer,
	FrameBufferRenderable,
	fg,
	type MouseEvent,
	type OptimizedBuffer,
	RGBA,
	ScrollBoxRenderable,
	StyledText,
	TextAttributes,
	type TextChunk,
	TextRenderable,
} from "@opentui/core"
import { truncate } from "../format"
import { createCanvas, flushHalfBlocks, hexToInt, type PixelCanvas } from "../pixels"
import {
	ACCENT,
	BG,
	DANGER,
	FG,
	FG_DIM,
	FG_MUTED,
	mixHex,
	SURFACE,
	SURFACE_HI,
	WARN,
} from "../theme"
import { defaultOfficeTheme, drawOffice, officeLabels } from "./draw"
import {
	describeDrop,
	type OfficeEffect,
	type PointerInput,
	pointer,
	stationEffect,
} from "./pointer"
import {
	type Actor,
	type ActorInput,
	actorById,
	createOffice,
	DESK_INSET,
	endDrag,
	layoutOffice,
	leave as leaveActor,
	type OfficeState,
	relayout,
	returnHome,
	sendEnvelope,
	sendToStation,
	stepOffice,
	syncActors,
	WALL_H,
} from "./scene"
import { type LibraryEntry, type Station, stationDetail } from "./stations"

/** The scale grows by one for every 88 columns and 44 rows of room. */
const COLS_PER_SCALE = 88
const ROWS_PER_SCALE = 44
/** The canvas never advances by more than this per frame, so a stalled frame does not teleport anyone. */
const MAX_STEP_MS = 100
/** Bayer 4×4 thresholds for the dissolve between the activity view and the office. */
const BAYER4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5] as const
/** The padding ring turns red while an agent is held: faintly over the canvas, strongly outside it. */
const TINT_INSIDE = mixHex(BG, DANGER, 0.08)
const TINT_OUTSIDE = mixHex(BG, DANGER, 0.25)
const IDLE_HINT = "drag an agent onto a station · out of the office to dismiss"
const TOO_SMALL = "enlarge the window to enter the office"
/** MouseButton.LEFT */
const LEFT_BUTTON = 0
/** The station picker is a card over the room, no wider than this and no narrower, if the window lets it. */
const PICKER_MAX_W = 84
const PICKER_MIN_W = 40
/** Rows the picker spends on its title, its footer and its padding. */
const PICKER_CHROME = 4
/** What an enabled station says in the picker when the room has no slot left for it. */
const NO_ROOM = "no room — enlarge the window"

/** What the user did in the station picker. */
export type PickerEvent =
	| { type: "pick"; index: number }
	/** A click beside the card: put it away. */
	| { type: "close" }

export interface OfficeViewDeps {
	/** Something the user did in the office that the app has to carry out. */
	onEffect: (effect: OfficeEffect) => void
	/** A click in the station picker: the row to toggle, or the room beside it. */
	onPicker?: (event: PickerEvent) => void
}

export interface OfficeView {
	/** Wrapper; absolutely positioned over its parent and hidden until the caller shows it. */
	node: BoxRenderable
	/** Start the frame loop with a fresh room for these stations. */
	show(stations: Station[], pairPrompt: string | null): void
	/** Stop the frame loop and drop any drag or overlay in progress. */
	hide(): void
	/** 0 = dissolved away … 1 = fully drawn. */
	setReveal(t: number): void
	/** Bring the cast in line with the current panes. */
	sync(inputs: ActorInput[]): void
	/** Fly an envelope between two desks. */
	message(from: string, to: string): void
	/** Walk a pane's agent out of the door. */
	leave(pane: string): void
	/** Move the selection by `delta` desks (wrapping); returns the selected pane, "" when none. */
	selectStep(delta: number): string
	/** The selected pane, "" when none. */
	selected(): string
	/** Send the selected agent to the station with this hotkey; null when there is no such effect. */
	station(hotkey: number): OfficeEffect | null
	/** Show or hide the todo board overlay. */
	toggleBoard(): void
	/** Swap the stations in the room without moving anyone: the user switched some on or off. */
	setStations(stations: Station[]): void
	/** Open the station picker over the room, or refresh it: one row per entry, `cursor`'s lit. */
	showPicker(entries: readonly LibraryEntry[], cursor: number): void
	/** Put the station picker away. */
	hidePicker(): void
}

/**
 * Device pixels per logical pixel for a canvas of `cols × rows` cells, and the logical canvas that
 * fits at that scale. Both sizes are even so every rectangle of the room lands on whole cells.
 */
export function officeGeometry(
	cols: number,
	rows: number,
): { scale: number; w: number; h: number } {
	const scale = Math.max(
		1,
		Math.min(Math.floor(cols / COLS_PER_SCALE), Math.floor((rows * 2) / ROWS_PER_SCALE)),
	)
	const even = (n: number) => n - (n % 2)
	return {
		scale,
		w: even(Math.floor(cols / scale)),
		h: even(Math.floor((rows * 2) / scale)),
	}
}

/** Whether the dissolve at `reveal` (0..1) already shows the terminal cell (cx, cy). */
export function dissolveShows(reveal: number, cx: number, cy: number): boolean {
	if (reveal >= 1) return true
	return reveal * 17 > (BAYER4[((cy & 3) << 2) | (cx & 3)] ?? 0) + 1
}

/**
 * Where a cell offset from the canvas' corner lands in logical pixels. A cell is two device rows
 * tall; the row used is the cell's lower one, so a pointer in the middle of a cell reads below the
 * line between its halves. Offsets outside the canvas give pixels outside it.
 */
export function cellToPixel(
	cellX: number,
	cellY: number,
	scale: number,
): { px: number; py: number } {
	return { px: Math.floor(cellX / scale), py: Math.floor((cellY * 2 + 1) / scale) }
}

/** Where the station picker sits and how big it is: `rows` is how many stations it lists at once. */
export interface PickerGeometry {
	left: number
	top: number
	width: number
	height: number
	rows: number
}

/**
 * The station picker over a stage of `cols × rows` cells drawn at `scale`: centred, as wide as the
 * room between the side columns' tiles allows, starting under the wall so the tiles being switched
 * on and off stay in view, and as tall as its `count` stations need (or as the window has).
 */
export function pickerGeometry(
	cols: number,
	rows: number,
	scale: number,
	count: number,
): PickerGeometry {
	const strip = DESK_INSET * scale + 1
	const width = Math.min(PICKER_MAX_W, Math.max(Math.min(PICKER_MIN_W, cols), cols - 2 * strip))
	const wall = Math.ceil((WALL_H * scale) / 2)
	const want = count + PICKER_CHROME
	// a window too short for the wall and a usable card gives up the wall's view first
	const top = Math.max(0, Math.min(wall + 1, rows - Math.min(want, 9)))
	const height = Math.max(1, Math.min(want, rows - top))
	return {
		left: Math.floor((cols - width) / 2),
		top,
		width,
		height,
		rows: Math.max(1, height - PICKER_CHROME),
	}
}

/**
 * The first station a `rows`-tall window over `count` of them shows, so that `cursor` is inside
 * the window while it moves as little as possible from `top`.
 */
export function pickerWindow(top: number, cursor: number, rows: number, count: number): number {
	const last = Math.max(0, count - rows)
	let next = top
	if (cursor < next) next = cursor
	else if (cursor >= next + rows) next = cursor - rows + 1
	return Math.max(0, Math.min(last, next))
}

/** One line of the station picker, as text: the inks are the painter's business. */
export interface PickerRow {
	mark: "[x]" | "[ ]"
	label: string
	icon: string
	detail: string
	/** On, but the room has no slot left for it. */
	crowded: boolean
}

/**
 * The row for one station in a card `width` columns wide: `[x] lint      broom      Run the…`.
 * `placed` says whether the room has a slot for it; `widths` pads the label and icon columns so
 * the rows line up. What does not fit is cut with an ellipsis.
 */
export function pickerRow(
	entry: LibraryEntry,
	placed: boolean,
	widths: { label: number; icon: number },
	width: number,
): PickerRow {
	const crowded = entry.enabled && !placed
	const room = width - (3 + 1 + widths.label + 1 + widths.icon + 1)
	const detail = crowded ? NO_ROOM : stationDetail(entry.station)
	return {
		mark: entry.enabled ? "[x]" : "[ ]",
		label: entry.station.label.padEnd(widths.label),
		icon: entry.station.icon.padEnd(widths.icon),
		detail: room > 0 ? truncate(detail, room) : "",
		crowded,
	}
}

const rgbaCache = new Map<number, RGBA>()

function rgba(color: number): RGBA {
	let v = rgbaCache.get(color)
	if (!v) {
		v = RGBA.fromInts((color >> 16) & 0xff, (color >> 8) & 0xff, color & 0xff, 255)
		rgbaCache.set(color, v)
	}
	return v
}

function hexOf(color: number): string {
	return `#${color.toString(16).padStart(6, "0")}`
}

function oneLine(text: string): string {
	return text.replace(/\s+/g, " ").trim()
}

/** One agent's block on the todo board. */
interface BoardEntry {
	id: string
	color: string
	what: string
	todos: { state: "pending" | "active" | "done"; text: string }[]
}

function boardEntries(state: OfficeState | null): BoardEntry[] {
	if (!state) return []
	return state.actors
		.filter((a) => a.phase !== "leaving")
		.map((a) => ({
			id: a.id,
			color: hexOf(a.color),
			what: oneLine(a.task || a.detail),
			todos: a.todos.map((t) => ({ state: t.state, text: oneLine(t.text) })),
		}))
}

export function createOfficeView(renderer: CliRenderer, deps: OfficeViewDeps): OfficeView {
	const theme = defaultOfficeTheme()
	const bgInt = hexToInt(BG)

	const node = new BoxRenderable(renderer, {
		id: "office",
		position: "absolute",
		top: 0,
		left: 0,
		width: "100%",
		height: "100%",
		zIndex: 5,
		flexDirection: "column",
		paddingLeft: 2,
		paddingRight: 2,
		paddingTop: 1,
		backgroundColor: BG,
		visible: false,
	})

	// The canvas takes whatever room the stage gets: the stage's size is copied onto it, and the
	// scene is laid out for the canvas' *own* buffer once layout has resized that.
	const stage = new BoxRenderable(renderer, {
		id: "officeStage",
		flexGrow: 1,
		onSizeChange: () => fitStage(),
	})
	node.add(stage)

	const canvasNode = new FrameBufferRenderable(renderer, {
		id: "officeCanvas",
		width: 1,
		height: 1,
		flexShrink: 0,
		onMouseDown: (e) => onPointer("down", e),
		onMouseDrag: (e) => onPointer("drag", e),
		onMouseDragEnd: (e) => onPointer("up", e),
		onMouseUp: (e) => onPointer("up", e),
		onMouseMove: (e) => onPointer("move", e),
		onMouseOut: (e) => onPointer("out", e),
	})
	stage.add(canvasNode)

	const inspector = new TextRenderable(renderer, {
		id: "officeInspector",
		content: "",
		flexShrink: 0,
		height: 1,
		wrapMode: "none",
		truncate: true,
		selectable: false,
	})
	node.add(inspector)

	// The todo board overlay: every agent's tasks, over the room.
	const board = new ScrollBoxRenderable(renderer, {
		id: "officeBoard",
		position: "absolute",
		top: 1,
		left: 2,
		right: 2,
		bottom: 1,
		zIndex: 10,
		padding: 1,
		backgroundColor: SURFACE,
		visible: false,
		scrollY: true,
		scrollX: false,
		verticalScrollbarOptions: {
			showArrows: false,
			trackOptions: { foregroundColor: ACCENT, backgroundColor: SURFACE_HI },
		},
		// A click anywhere on the card puts it away again.
		onMouseDown: () => toggleBoard(),
	})
	// A click must not hand the keys to the box: the global handler owns them.
	board.focusable = false
	const boardList = new BoxRenderable(renderer, { id: "officeBoardList", flexDirection: "column" })
	board.add(boardList)
	stage.add(board)

	// The station picker: a card over the room that lists every station of the library, a window
	// of its rows at a time. The room underneath stays in view and re-lays out as stations switch.
	const picker = new BoxRenderable(renderer, {
		id: "officePicker",
		position: "absolute",
		zIndex: 11,
		flexDirection: "column",
		paddingLeft: 2,
		paddingRight: 2,
		paddingTop: 1,
		paddingBottom: 1,
		backgroundColor: SURFACE,
		visible: false,
		// the wheel moves the window over the list, not the cursor
		onMouseScroll: (e) => {
			e.stopPropagation()
			const direction = e.scroll?.direction
			if (direction === "up" || direction === "down") scrollPicker(direction === "up" ? -1 : 1)
		},
	})
	const pickerLine = (id: string) =>
		new TextRenderable(renderer, {
			id,
			content: "",
			flexShrink: 0,
			height: 1,
			wrapMode: "none",
			truncate: true,
			selectable: false,
		})
	const pickerTitle = pickerLine("officePickerTitle")
	const pickerList = new BoxRenderable(renderer, {
		id: "officePickerList",
		flexDirection: "column",
		flexGrow: 1,
	})
	const pickerFoot = pickerLine("officePickerFoot")
	picker.add(pickerTitle)
	picker.add(pickerList)
	picker.add(pickerFoot)
	stage.add(picker)

	let stations: Station[] = []
	let pairPrompt: string | null = null
	let inputs: ActorInput[] = []
	let state: OfficeState | null = null
	let canvas: PixelCanvas | null = null
	let scale = 1
	/** Cells of the canvas' buffer that `state` and `canvas` were built for. */
	let builtCols = 0
	let builtRows = 0
	/** The size last copied from the stage onto the canvas. */
	let wantCols = 0
	let wantRows = 0
	let reveal = 1
	let dirty = true
	let active = false
	let boardOpen = false
	let boardSignature = ""
	let tint = BG
	let inspectorKey = ""
	let seq = 0
	let pickerOpen = false
	let pickerEntries: readonly LibraryEntry[] = []
	let pickerCursor = 0
	/** The first station the picker shows. */
	let pickerTop = 0
	const pickerRows: { box: BoxRenderable; text: TextRenderable }[] = []

	function fitStage(): void {
		const w = stage.width
		const h = stage.height
		if (w < 1 || h < 1 || (w === wantCols && h === wantRows)) return
		wantCols = w
		wantRows = h
		canvasNode.width = w
		canvasNode.height = h
		paintPicker()
	}

	/** Lay the room out for the canvas buffer's current size, keeping the cast when there is one. */
	function rebuild(cols: number, rows: number): void {
		builtCols = cols
		builtRows = rows
		const geometry = officeGeometry(cols, rows)
		scale = geometry.scale
		const layout = layoutOffice(geometry.w, geometry.h, stations, inputs.length)
		if (!layout) {
			state = null
			canvas = null
		} else {
			canvas = createCanvas(geometry.w, geometry.h, bgInt)
			if (state) {
				relayout(state, layout)
			} else {
				state = createOffice(layout)
				syncActors(state, inputs, Date.now())
			}
		}
		dirty = true
		// which stations the room has a slot for may have changed
		paintPicker()
	}

	// --- mouse ---------------------------------------------------------------------
	function toPointer(type: PointerInput["type"], e: MouseEvent): PointerInput {
		const cellX = e.x - canvasNode.x
		const cellY = e.y - canvasNode.y
		const inside = cellX >= 0 && cellX < canvasNode.width && cellY >= 0 && cellY < canvasNode.height
		return { type, ...cellToPixel(cellX, cellY, scale), inside, time: Date.now() }
	}

	function onPointer(type: PointerInput["type"], e: MouseEvent): void {
		e.stopPropagation()
		// only the left button acts; moves and leaves carry no button of their own
		if ((type === "down" || type === "drag" || type === "up") && e.button !== LEFT_BUTTON) return
		// the room is not live under the picker: a click beside the card puts the card away
		if (pickerOpen) {
			if (type === "down") deps.onPicker?.({ type: "close" })
			return
		}
		// the scene is still dissolving in (or out): nothing to grab yet
		if (!state || reveal < 1) return
		const effect = pointer(state, toPointer(type, e), pairPrompt)
		dirty = true
		refreshChrome()
		if (effect) deps.onEffect(effect)
	}

	// --- painting ------------------------------------------------------------------
	function drawNotice(buf: OptimizedBuffer): void {
		const text = TOO_SMALL.slice(0, buf.width)
		const x = Math.max(0, Math.floor((buf.width - text.length) / 2))
		buf.drawText(text, x, Math.floor(buf.height / 2), rgba(hexToInt(FG_MUTED)), rgba(bgInt))
	}

	/** Hide the cells the dissolve has not reached yet. */
	function dissolve(buf: OptimizedBuffer): void {
		const blank = rgba(bgInt)
		for (let cy = 0; cy < buf.height; cy++) {
			for (let cx = 0; cx < buf.width; cx++) {
				if (!dissolveShows(reveal, cx, cy)) buf.setCell(cx, cy, " ", blank, blank)
			}
		}
	}

	/** Text the canvas cannot hold, centred in the room each label reserves. */
	function drawLabels(buf: OptimizedBuffer, st: OfficeState, c: PixelCanvas): void {
		for (const label of officeLabels(st, theme)) {
			const room = label.width * scale
			const x = label.x * scale + Math.max(0, Math.floor((room - label.text.length) / 2))
			const y = (label.y * scale) / 2
			if (y >= buf.height || x >= buf.width) continue
			const below = Math.min(c.h - 1, Math.floor((y * 2 + 1) / scale))
			const under = c.px[below * c.w + Math.min(c.w - 1, Math.floor(x / scale))] ?? bgInt
			buf.drawText(
				label.text,
				x,
				y,
				rgba(label.color),
				rgba(label.bg ?? under),
				label.bold ? TextAttributes.BOLD : 0,
			)
		}
	}

	function redraw(): void {
		const buf = canvasNode.frameBuffer
		buf.clear(rgba(bgInt))
		if (!state || !canvas) {
			drawNotice(buf)
		} else {
			drawOffice(state, canvas, theme)
			flushHalfBlocks(canvas, buf, scale)
			if (reveal < 1) dissolve(buf)
			else drawLabels(buf, state, canvas)
		}
		canvasNode.requestRender()
	}

	// --- chrome: padding ring and inspector ----------------------------------------
	function dropInk(st: OfficeState, text: string): string {
		const drag = st.drag
		if (drag && (!drag.inside || text.includes("→ dismiss "))) return DANGER
		if (drag && text.startsWith(`${drag.actor} is a shell`)) return WARN
		return FG
	}

	function actorChunks(a: Actor): TextChunk[] {
		const parts: string[] = [a.agent ?? "shell"]
		if (a.kind !== "shell") parts.push(oneLine(`${a.kind} ${a.detail}`))
		if (a.task) parts.push(`task: ${oneLine(a.task)}`)
		if (a.todos.length > 0) {
			const done = a.todos.filter((t) => t.state === "done").length
			parts.push(`todos ${done}/${a.todos.length}`)
		}
		return [fg(hexOf(a.color))("● "), bold(fg(FG)(a.id)), fg(FG_MUTED)(`  ${parts.join(" · ")}`)]
	}

	function inspectorChunks(): TextChunk[] {
		const choice = pickerOpen ? pickerEntries[pickerCursor] : undefined
		if (choice) {
			const what = oneLine(stationDetail(choice.station))
			return [bold(fg(FG)(choice.station.label)), fg(FG_MUTED)(` · ${what}`)]
		}
		const st = state
		if (!st) return [fg(FG_DIM)("")]
		if (st.drag) {
			const text = oneLine(describeDrop(st, pairPrompt))
			if (text) return [fg(dropInk(st, text))(text)]
		}
		if (st.hoverStation) {
			const slot = st.layout.stations.find((s) => s.station.id === st.hoverStation)
			if (slot) {
				const prompt = slot.station.prompt ? ` · ${oneLine(slot.station.prompt)}` : ""
				return [fg(FG_MUTED)(`${slot.station.label} — drop an agent here${prompt}`)]
			}
		}
		const actor = actorById(st, st.hovered) ?? actorById(st, st.selected)
		if (actor) return actorChunks(actor)
		return [fg(FG_DIM)(IDLE_HINT)]
	}

	function refreshChrome(): void {
		const want = state?.drag ? (state.drag.inside ? TINT_INSIDE : TINT_OUTSIDE) : BG
		if (want !== tint) {
			tint = want
			node.backgroundColor = want
		}
		const chunks = inspectorChunks()
		const key = chunks.map((c) => `${c.text}\u0000${String(c.fg)}`).join("\u0001")
		if (key === inspectorKey) return
		inspectorKey = key
		inspector.content = new StyledText(chunks)
	}

	// --- todo board ----------------------------------------------------------------
	function rebuildBoard(force = false): void {
		const entries = boardEntries(state)
		const signature = JSON.stringify(entries)
		if (!force && signature === boardSignature) return
		boardSignature = signature
		for (const child of [...boardList.getChildren()]) child.destroy()
		const line = (chunks: TextChunk[]) =>
			new TextRenderable(renderer, {
				id: `board-${seq++}`,
				content: new StyledText(chunks),
				wrapMode: "none",
				truncate: true,
				selectable: false,
			})
		if (entries.length === 0) {
			boardList.add(line([fg(FG_DIM)("no agents yet")]))
			return
		}
		for (const entry of entries) {
			const card = new BoxRenderable(renderer, {
				id: `board-${seq++}`,
				flexDirection: "column",
				flexShrink: 0,
				marginBottom: 1,
			})
			card.add(
				line([
					fg(entry.color)("● "),
					bold(fg(FG)(entry.id)),
					...(entry.what ? [fg(FG_MUTED)(` — ${entry.what}`)] : []),
				]),
			)
			if (entry.todos.length === 0) card.add(line([fg(FG_DIM)("  no tasks yet")]))
			for (const todo of entry.todos) {
				if (todo.state === "done") card.add(line([fg(FG_DIM)(`  ☑ ${todo.text}`)]))
				else if (todo.state === "active") card.add(line([bold(fg(FG)(`  ◐ ${todo.text}`))]))
				else card.add(line([fg(FG_MUTED)(`  ☐ ${todo.text}`)]))
			}
			boardList.add(card)
		}
	}

	function toggleBoard(): void {
		boardOpen = !boardOpen
		board.visible = boardOpen
		if (boardOpen) {
			rebuildBoard(true)
			board.scrollTo(0)
		}
	}

	// --- station picker ------------------------------------------------------------
	function pickRow(i: number, e: MouseEvent): void {
		e.stopPropagation()
		if (e.button === LEFT_BUTTON) deps.onPicker?.({ type: "pick", index: pickerTop + i })
	}

	/** Keep exactly `count` rows in the list: one clickable line per station the card shows. */
	function ensurePickerRows(count: number): void {
		while (pickerRows.length < count) {
			const i = pickerRows.length
			const box = new BoxRenderable(renderer, {
				id: `picker-row-${i}`,
				flexDirection: "column",
				flexShrink: 0,
				height: 1,
				onMouseDown: (e) => pickRow(i, e),
			})
			const text = new TextRenderable(renderer, {
				id: `picker-text-${i}`,
				content: "",
				wrapMode: "none",
				truncate: true,
				selectable: false,
			})
			box.add(text)
			pickerList.add(box)
			pickerRows.push({ box, text })
		}
		while (pickerRows.length > count) pickerRows.pop()?.box.destroy()
	}

	/**
	 * Fit the card to the stage as it is now and paint the stations its window shows; `follow`
	 * slides the window so the cursor is in it (the wheel paints without).
	 */
	function paintPicker(follow = true): void {
		if (!pickerOpen) return
		const count = pickerEntries.length
		const geometry = pickerGeometry(stage.width, stage.height, scale, count)
		picker.left = geometry.left
		picker.top = geometry.top
		picker.width = geometry.width
		picker.height = geometry.height
		ensurePickerRows(geometry.rows)
		if (follow) pickerTop = pickerWindow(pickerTop, pickerCursor, geometry.rows, count)

		// once the room exists, a station switched on without a slot says so
		const placed = state ? new Set(state.layout.stations.map((s) => s.station.id)) : null
		const widths = {
			label: Math.min(12, Math.max(1, ...pickerEntries.map((e) => e.station.label.length))),
			icon: Math.max(1, ...pickerEntries.map((e) => e.station.icon.length)),
		}
		pickerRows.forEach((row, i) => {
			const at = pickerTop + i
			const entry = pickerEntries[at]
			row.box.backgroundColor = at === pickerCursor ? SURFACE_HI : SURFACE
			if (!entry) {
				row.text.content = ""
				return
			}
			const line = pickerRow(
				entry,
				placed?.has(entry.station.id) ?? true,
				widths,
				geometry.width - 4,
			)
			const on = entry.enabled
			row.text.content = new StyledText([
				on ? bold(fg(ACCENT)(line.mark)) : fg(FG_DIM)(line.mark),
				on ? bold(fg(FG)(` ${line.label} `)) : fg(FG_MUTED)(` ${line.label} `),
				fg(FG_DIM)(`${line.icon} `),
				fg(line.crowded ? WARN : on ? FG_MUTED : FG_DIM)(line.detail),
			])
		})
		const onCount = pickerEntries.filter((e) => e.enabled).length
		pickerTitle.content = new StyledText([
			bold(fg(FG)("stations")),
			fg(FG_DIM)(`  ${onCount} of ${count} on`),
		])
		const below = Math.max(0, count - pickerTop - pickerRows.length)
		const more = [pickerTop > 0 ? `↑ ${pickerTop} more` : "", below > 0 ? `↓ ${below} more` : ""]
		pickerFoot.content = new StyledText([fg(FG_DIM)(more.filter(Boolean).join("  "))])
	}

	function scrollPicker(delta: number): void {
		const last = Math.max(0, pickerEntries.length - pickerRows.length)
		const next = Math.max(0, Math.min(last, pickerTop + delta))
		if (next === pickerTop) return
		pickerTop = next
		paintPicker(false)
	}

	function hidePicker(): void {
		if (!pickerOpen) return
		pickerOpen = false
		picker.visible = false
		refreshChrome()
	}

	/** Let go of whatever the pointer holds: a held agent walks back to its desk. */
	function abortDrag(): void {
		if (!state) return
		const held = endDrag(state)
		if (held) returnHome(state, held)
		state.press = null
	}

	// --- frame loop ----------------------------------------------------------------
	async function tick(deltaMs: number): Promise<void> {
		if (!active) return
		const buf = canvasNode.frameBuffer
		if (buf.width !== builtCols || buf.height !== builtRows) rebuild(buf.width, buf.height)
		if (state && stepOffice(state, Math.min(deltaMs, MAX_STEP_MS))) dirty = true
		if (!dirty) return
		dirty = false
		redraw()
		refreshChrome()
	}

	return {
		node,

		show(nextStations, nextPairPrompt) {
			stations = nextStations
			pairPrompt = nextPairPrompt
			state = null
			canvas = null
			builtCols = 0
			builtRows = 0
			boardOpen = false
			board.visible = false
			hidePicker()
			dirty = true
			if (active) return
			active = true
			renderer.setFrameCallback(tick)
		},

		hide() {
			if (active) {
				active = false
				renderer.removeFrameCallback(tick)
			}
			abortDrag()
			boardOpen = false
			board.visible = false
			hidePicker()
			node.backgroundColor = BG
			tint = BG
		},

		setReveal(t) {
			const next = Math.max(0, Math.min(1, t))
			if (next === reveal) return
			reveal = next
			dirty = true
		},

		sync(next) {
			inputs = next
			if (state) {
				const { w, h } = state.layout
				const layout = layoutOffice(w, h, stations, inputs.length)
				if (
					layout &&
					(layout.mode !== state.layout.mode || layout.capacity !== state.layout.capacity)
				) {
					relayout(state, layout)
				}
				syncActors(state, inputs, Date.now())
				dirty = true
				refreshChrome()
			}
			if (boardOpen) rebuildBoard()
		},

		message(from, to) {
			if (!state) return
			sendEnvelope(state, from, to)
			dirty = true
		},

		leave(pane) {
			if (!state) return
			leaveActor(state, pane)
			dirty = true
			refreshChrome()
		},

		selectStep(delta) {
			const st = state
			if (!st) return ""
			const ids = st.actors.filter((a) => a.phase !== "leaving").map((a) => a.id)
			if (ids.length === 0) return ""
			const at = ids.indexOf(st.selected)
			const next =
				at < 0 ? (delta >= 0 ? 0 : ids.length - 1) : (at + delta + ids.length) % ids.length
			st.selected = ids[next] ?? ""
			dirty = true
			refreshChrome()
			return st.selected
		},

		selected: () => state?.selected ?? "",

		station(hotkey) {
			const st = state
			if (!st || hotkey < 1) return null
			const actor = actorById(st, st.selected)
			const slot = st.layout.stations.find((s) => s.hotkey === hotkey)
			if (!actor || !slot) return null
			const effect = stationEffect(actor, slot)
			// a refused visit would only walk the agent somewhere it cannot do anything
			if (effect.type !== "refuse") sendToStation(st, actor.id, slot.station.id, Date.now())
			dirty = true
			return effect
		},

		toggleBoard,

		setStations(next) {
			stations = next
			if (builtCols > 0 && builtRows > 0) rebuild(builtCols, builtRows)
			dirty = true
			refreshChrome()
		},

		showPicker(entries, cursor) {
			pickerEntries = entries
			pickerCursor = Math.max(0, Math.min(entries.length - 1, cursor))
			if (!pickerOpen) {
				pickerOpen = true
				abortDrag()
				if (boardOpen) toggleBoard()
				picker.visible = true
			}
			paintPicker()
			dirty = true
			refreshChrome()
		},

		hidePicker,
	}
}
