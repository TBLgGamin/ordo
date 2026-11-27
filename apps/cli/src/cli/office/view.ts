/**
 * The office view: an OpenTUI wrapper around the pure office core. It owns the canvas renderable,
 * the frame loop that steps and paints the scene, the mouse mapping (terminal cell → logical
 * pixel), the inspector row and the todo-board overlay. Everything that decides *what happens*
 * lives in scene.ts and pointer.ts; this file only feeds them input and shows the result.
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
} from "./scene"
import type { Station } from "./stations"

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

export interface OfficeViewDeps {
	/** Something the user did in the office that the app has to carry out. */
	onEffect: (effect: OfficeEffect) => void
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

	function fitStage(): void {
		const w = stage.width
		const h = stage.height
		if (w < 1 || h < 1 || (w === wantCols && h === wantRows)) return
		wantCols = w
		wantRows = h
		canvasNode.width = w
		canvasNode.height = h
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
			dirty = true
			return
		}
		canvas = createCanvas(geometry.w, geometry.h, bgInt)
		if (state) {
			relayout(state, layout)
		} else {
			state = createOffice(layout)
			syncActors(state, inputs, Date.now())
		}
		dirty = true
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
			if (state) {
				const held = endDrag(state)
				if (held) returnHome(state, held)
				state.press = null
			}
			boardOpen = false
			board.visible = false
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
	}
}
