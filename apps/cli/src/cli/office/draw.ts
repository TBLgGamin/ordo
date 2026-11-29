/**
 * Paints the office scene into a pixel canvas, plus the text labels the canvas cannot hold.
 * Pure: reads `OfficeState`, writes pixels. The caller flushes the canvas and draws the labels.
 */

import type { ActivityKind } from "../../app/activity"
import { truncate } from "../format"
import { drawLogo, type LogoRaster, rasterLogo } from "../logo"
import { blit, fillRect, hexToInt, mixInt, type PixelCanvas, setPx } from "../pixels"
import {
	ACCENT,
	ACCENT_BRIGHT,
	BG,
	FG,
	FG_DIM,
	FG_MUTED,
	mixHex,
	SURFACE,
	SURFACE_HI,
} from "../theme"
import {
	ACTOR_H,
	ACTOR_W,
	type Actor,
	actorById,
	BOARD_PAGE_MS,
	bubbleFor,
	MONITOR_BLINK_MS,
	type OfficeState,
	type Rect,
	type StationSlot,
	THINK_DOT_MS,
	WAITING_BLINK_MS,
	WALL_H,
} from "./scene"
import {
	artPalette,
	BUBBLE_H,
	BUBBLE_W,
	bubbleRows,
	characterPalette,
	characterRows,
	ENVELOPE_PALETTE,
	ENVELOPE_ROWS,
	HELPER_ROWS,
	STATION_ANIM_MS,
	STATION_ART,
} from "./sprites"

/** The colours the scene takes from the app theme, as 0xRRGGBB. */
export interface OfficeTheme {
	accent: number
	accentBright: number
	bg: number
	surface: number
	surfaceHi: number
	fg: number
	fgMuted: number
	fgDim: number
	wall: number
	skirting: number
	floorA: number
	floorB: number
}

let defaultTheme: OfficeTheme | undefined

/** The office palette derived from the app's theme tokens. */
export function defaultOfficeTheme(): OfficeTheme {
	defaultTheme ??= {
		accent: hexToInt(ACCENT),
		accentBright: hexToInt(ACCENT_BRIGHT),
		bg: hexToInt(BG),
		surface: hexToInt(SURFACE),
		surfaceHi: hexToInt(SURFACE_HI),
		fg: hexToInt(FG),
		fgMuted: hexToInt(FG_MUTED),
		fgDim: hexToInt(FG_DIM),
		wall: hexToInt(mixHex(ACCENT, "#0a0a0a", 0.82)),
		skirting: hexToInt(mixHex(ACCENT, "#0a0a0a", 0.7)),
		floorA: 0x151515,
		floorB: 0x1a1a1a,
	}
	return defaultTheme
}

/** A line of text for the caller to draw over the canvas. Positions are logical px, `y` even. */
export interface Label {
	x: number
	y: number
	/** Columns of room at scale 1 (logical px); `text` never exceeds it. */
	width: number
	text: string
	color: number
	bold: boolean
	bg?: number
}

/** Hairline frame colours and furniture woods; the rest of the palette comes from the theme. */
const FRAME = 0x3a3a3a
const BEZEL = 0x3d3d3d
const BOARD_FRAME = 0x6b5439
const CHALKBOARD = 0x1f2b26
const CHALK = 0xe8e8e8
const CHALK_DIM = 0x8a9a92
const DOOR_LEAF = 0x5b4636
const DESK_TOP = 0x8a6f4d
const DESK_EDGE = 0xa58a63
const DESK_FRONT = 0x6b5439
const DESK_SHADE = 0x4f3e2b
const KEYBOARD = 0x4a4a4a
const SCREEN_OFF = 0x161616
const SHADOW = 0x000000
const FLOOR_SHADOW = 0x0c0c0c

let posterRaster: LogoRaster | undefined

function drawFloor(c: PixelCanvas, theme: OfficeTheme): void {
	for (let y = WALL_H; y < c.h; y++) {
		for (let x = 0; x < c.w; x++) {
			c.px[y * c.w + x] = ((x >> 2) + (y >> 2)) & 1 ? theme.floorB : theme.floorA
		}
	}
}

function drawWall(c: PixelCanvas, theme: OfficeTheme): void {
	fillRect(c, 0, 0, c.w, WALL_H, theme.wall)
	fillRect(c, 0, WALL_H - 1, c.w, 1, theme.skirting)
}

function drawPoster(c: PixelCanvas, r: Rect, theme: OfficeTheme): void {
	posterRaster ??= rasterLogo("symbol", r.w, r.h)
	drawLogo(c, posterRaster, r.x, r.y, {
		bg: theme.surface,
		ink: theme.fg,
		pane: theme.accent,
		glow: theme.accentBright,
	})
}

function drawBoard(c: PixelCanvas, board: Rect): void {
	fillRect(c, board.x, board.y, board.w, board.h, BOARD_FRAME)
	fillRect(c, board.x + 1, board.y + 1, board.w - 2, board.h - 2, CHALKBOARD)
}

/** What an agent is working on, for the board: its active todo, its reported task, its next todo. */
function boardTask(a: Actor): string {
	const active = a.todos.find((t) => t.state === "active")
	if (active) return active.text
	if (a.task !== "") return a.task
	const next = a.todos.find((t) => t.state === "pending")
	if (next) return next.text
	return a.todos.length > 0 ? "all done" : ""
}

/**
 * The board's text: one chalk line per agent with work to show (name in its colour, the task,
 * `done/total` right-aligned), four lines at a time, paging every `BOARD_PAGE_MS` when more agents
 * have tasks than fit.
 */
function boardLines(state: OfficeState, board: Rect, theme: OfficeTheme): Label[] {
	const x = board.x + 1
	const width = board.w - 2
	const rows = [board.y + 2, board.y + 4, board.y + 6, board.y + 8]
	const working = state.actors.filter((a) => a.phase !== "leaving" && boardTask(a) !== "")
	if (working.length === 0) {
		const text = truncate("no tasks yet", width)
		return [
			{
				x,
				y: board.y + 4,
				width: text.length,
				text,
				color: CHALK_DIM,
				bold: false,
				bg: CHALKBOARD,
			},
		]
	}
	const pages = Math.ceil(working.length / rows.length)
	const page = Math.floor(state.time / BOARD_PAGE_MS) % pages
	const labels: Label[] = []
	working.slice(page * rows.length, (page + 1) * rows.length).forEach((a, i) => {
		const y = rows[i] ?? board.y
		const done = a.todos.filter((t) => t.state === "done").length
		const count = a.todos.length > 0 ? ` ${done}/${a.todos.length}` : ""
		const name = truncate(a.id, Math.min(10, width))
		const room = width - name.length - 1 - count.length
		labels.push({
			x,
			y,
			width: name.length,
			text: name,
			color: a.color,
			bold: true,
			bg: CHALKBOARD,
		})
		if (room >= 4) {
			const task = truncate(boardTask(a).replace(/\s+/g, " "), room)
			labels.push({
				x: x + name.length + 1,
				y,
				width: task.length,
				text: task,
				color: CHALK,
				bold: false,
				bg: CHALKBOARD,
			})
		}
		if (count !== "" && room >= 0) {
			labels.push({
				x: x + width - count.length,
				y,
				width: count.length,
				text: count,
				color: done === a.todos.length ? theme.accent : CHALK_DIM,
				bold: false,
				bg: CHALKBOARD,
			})
		}
	})
	if (pages > 1) {
		const marker = `${page + 1}/${pages}`
		labels.push({
			x: board.x + 1,
			y: board.y + board.h - 2,
			width: marker.length,
			text: marker,
			color: CHALK_DIM,
			bold: false,
			bg: BOARD_FRAME,
		})
	}
	return labels
}

function drawDoor(c: PixelCanvas, door: Rect, theme: OfficeTheme): void {
	fillRect(c, door.x, door.y, door.w, door.h, FRAME)
	fillRect(c, door.x + 1, door.y + 1, door.w - 2, door.h - 1, DOOR_LEAF)
	setPx(c, door.x + door.w - 3, door.y + 7, theme.accent)
}

/** Tile labels (`3 tests`) are cut to this many columns so neighbouring tiles' labels stay apart. */
const TILE_LABEL_MAX = 10

/**
 * A station standing on the floor (with a contact shadow) or against the wall: at rest, or
 * playing its two "in use" frames while an agent stands at its spot by it.
 */
function drawTile(c: PixelCanvas, slot: StationSlot, state: OfficeState, theme: OfficeTheme): void {
	const { x, y, w, h } = slot.rect
	const art = STATION_ART[slot.station.icon]
	const used = state.actors.some(
		(a) => a.phase === "trip" && a.tripStation === slot.station.id && a.x === a.tx && a.y === a.ty,
	)
	const rows = used ? art.active[Math.floor(state.time / STATION_ANIM_MS) % 2] : art.idle
	if (y >= WALL_H) fillRect(c, x, y + h - 1, w, 1, FLOOR_SHADOW)
	blit(c, rows ?? art.idle, x, y, artPalette(theme.accent, theme.accentBright))
}

/** A 1 px frame just outside `r`. */
function outline(c: PixelCanvas, r: Rect, color: number): void {
	fillRect(c, r.x - 1, r.y - 1, r.w + 2, 1, color)
	fillRect(c, r.x - 1, r.y + r.h, r.w + 2, 1, color)
	fillRect(c, r.x - 1, r.y, 1, r.h, color)
	fillRect(c, r.x + r.w, r.y, 1, r.h, color)
}

/** Corner brackets around a sprite's box. */
function brackets(c: PixelCanvas, x: number, y: number, color: number): void {
	const l = x - 1
	const t = y - 1
	const r = x + ACTOR_W
	const b = y + ACTOR_H
	for (const [cx, cy, dx, dy] of [
		[l, t, 1, 1],
		[r, t, -1, 1],
		[l, b, 1, -1],
		[r, b, -1, -1],
	] as const) {
		setPx(c, cx, cy, color)
		setPx(c, cx + dx, cy, color)
		setPx(c, cx, cy + dy, color)
	}
}

function monitorColor(owner: Actor, time: number): number {
	switch (owner.kind) {
		case "shell":
		case "idle":
		case "spawning":
		case "waiting":
			return SCREEN_OFF
		case "editing":
		case "running":
			return Math.floor(time / MONITOR_BLINK_MS) % 2 === 1
				? mixInt(owner.color, 0xffffff, 0.4)
				: owner.color
		default:
			return owner.color
	}
}

/**
 * Desk, keyboard, monitor and the helpers at a seated agent's desk. The agent sits at the left
 * (`homeOf`), the monitor stands to its right so its face and the screen are both in view. While
 * the owner is still setting it up (`owner.desk` < 1) it goes together in stages: the frame
 * unfolds from the floor up, then the top goes on, then the monitor and keyboard.
 */
function drawDesk(c: PixelCanvas, cell: Rect, owner: Actor, time: number): void {
	const { x, y } = cell
	const built = owner.desk
	if (built < 0.5) {
		// the frame unfolds upward from the floor line, a row at a time
		const rows = Math.max(1, Math.ceil((built / 0.5) * 4))
		fillRect(c, x + 1, y + 12 - rows, 14, rows, DESK_FRONT)
		fillRect(c, x + 1, y + 11, 14, 1, DESK_SHADE)
		return
	}
	// desk: lit front edge, top, front panel with a drawer line, dark foot
	fillRect(c, x + 1, y + 7, 14, 1, DESK_EDGE)
	fillRect(c, x + 1, y + 8, 14, 1, DESK_TOP)
	fillRect(c, x + 1, y + 9, 14, 3, DESK_FRONT)
	fillRect(c, x + 1, y + 11, 14, 1, DESK_SHADE)
	fillRect(c, x + 3, y + 10, 3, 1, DESK_SHADE)
	if (built < 0.75) return
	// monitor: bezel, stand, keyboard; the screen stays dark until the desk is done
	fillRect(c, x + 9, y + 2, 6, 5, BEZEL)
	fillRect(c, x + 10, y + 3, 4, 3, built < 1 ? SCREEN_OFF : monitorColor(owner, time))
	fillRect(c, x + 11, y + 6, 2, 1, BEZEL)
	fillRect(c, x + 2, y + 7, 5, 1, KEYBOARD)
	if (built < 1) return
	const helpers = Math.min(2, owner.helpers)
	if (helpers >= 1) {
		blit(c, HELPER_ROWS, x + 11, y + 7, characterPalette(`${owner.id}:1`, owner.color))
	}
	if (helpers >= 2) {
		blit(c, HELPER_ROWS, x + 7, y + 7, characterPalette(`${owner.id}:2`, owner.color))
	}
}

function drawActor(c: PixelCanvas, a: Actor, state: OfficeState, theme: OfficeTheme): void {
	const x = Math.round(a.x)
	const y = Math.round(a.y)
	blit(c, characterRows(a.pose, a.frame), x, y, characterPalette(a.id, a.color), a.facing === -1)
	if (a.id === state.selected) brackets(c, x, y, theme.accent)
	else if (a.id === state.hovered) brackets(c, x, y, theme.fgDim)
}

function drawBubble(c: PixelCanvas, a: Actor, state: OfficeState, theme: OfficeTheme): void {
	const kind = bubbleFor(a, state.time)
	if (!kind) return
	const tick =
		kind === "thinking"
			? Math.floor(state.time / THINK_DOT_MS)
			: kind === "waiting"
				? Math.floor(state.time / WAITING_BLINK_MS)
				: 0
	const x = Math.max(0, Math.min(c.w - BUBBLE_W, Math.round(a.x) + 5))
	const y = Math.max(0, Math.min(c.h - BUBBLE_H, Math.round(a.y) - 8))
	blit(c, bubbleRows(kind, tick), x, y, artPalette(theme.accent, theme.accentBright))
}

/** Everything that stands on the floor, painted back to front. */
function drawFloorPlan(state: OfficeState, c: PixelCanvas, theme: OfficeTheme): void {
	const { layout } = state
	const items: { key: number; paint: () => void }[] = []
	if (layout.mode === "desk") {
		// a cell has a desk only once an agent has arrived and set it up; an empty floor stays empty
		for (const owner of state.actors) {
			const cell = layout.cells[owner.cell]
			if (!cell || owner.phase === "leaving" || owner.desk <= 0) continue
			items.push({ key: cell.y + 2, paint: () => drawDesk(c, cell, owner, state.time) })
		}
	}
	for (const a of state.actors) {
		if (a.phase === "dragged") continue
		items.push({ key: Math.round(a.y), paint: () => drawActor(c, a, state, theme) })
	}
	items.sort((p, q) => p.key - q.key)
	for (const item of items) item.paint()
}

function drawEnvelopes(state: OfficeState, c: PixelCanvas): void {
	for (const e of state.envelopes) {
		const arc = 32 * e.t * (1 - e.t)
		const x = Math.round(e.fromX + (e.toX - e.fromX) * e.t) - 2
		const y = Math.round(e.fromY + (e.toY - e.fromY) * e.t - arc) - 1
		blit(c, ENVELOPE_ROWS, x, y, ENVELOPE_PALETTE)
	}
}

/** The actor being dragged hangs from the pointer, shadow below. */
function drawDragged(state: OfficeState, c: PixelCanvas): void {
	const drag = state.drag
	if (!drag) return
	const a = actorById(state, drag.actor)
	if (!a) return
	const x = drag.px - ACTOR_W / 2
	const y = drag.py - ACTOR_H / 2
	fillRect(c, x + 1, y + 11, 6, 1, SHADOW)
	blit(c, characterRows("dangle", a.frame), x, y, characterPalette(a.id, a.color))
}

/** Paint the whole scene into `canvas`. */
export function drawOffice(state: OfficeState, canvas: PixelCanvas, theme: OfficeTheme): void {
	const { layout } = state
	drawFloor(canvas, theme)
	drawWall(canvas, theme)
	drawPoster(canvas, layout.poster, theme)
	if (layout.board) drawBoard(canvas, layout.board)
	if (layout.door) drawDoor(canvas, layout.door, theme)
	for (const slot of layout.stations) {
		if (slot.rect !== layout.board && slot.rect !== layout.door)
			drawTile(canvas, slot, state, theme)
	}
	if (state.drag) {
		for (const slot of layout.stations) {
			const hot = slot.station.id === state.hoverStation
			outline(canvas, slot.rect, hot ? theme.accentBright : theme.accent)
		}
	}
	drawFloorPlan(state, canvas, theme)
	// in desk mode the label under each desk names the activity; only "needs you" keeps a bubble
	for (const a of state.actors) {
		if (layout.mode === "desk" && a.kind !== "waiting") continue
		drawBubble(canvas, a, state, theme)
	}
	drawEnvelopes(state, canvas)
	drawDragged(state, canvas)
}

/** What a seated agent is doing, in a word or two, for the label under its desk. */
const VERBS: Record<ActivityKind, string> = {
	spawning: "starting",
	shell: "shell",
	idle: "idle",
	thinking: "thinking",
	editing: "editing",
	running: "running",
	reading: "reading",
	searching: "searching",
	browsing: "browsing",
	planning: "planning",
	delegating: "delegating",
	messaging: "messaging",
	waiting: "needs you",
}

/** Where an actor is, if it is at (or on its way to) a station: that station's slot. */
function visiting(state: OfficeState, a: Actor): StationSlot | undefined {
	if (a.phase !== "trip" || a.tripStation === "") return undefined
	return state.layout.stations.find((s) => s.station.id === a.tripStation)
}

/**
 * Text that goes over the canvas. Under each desk: the agent's name in its colour and, in desk
 * mode, what it is doing (`needs you` in the accent, the station's label while at one). `+N` for
 * agents without a desk. Under every station: `key label` as a chip, lit in the accent while an
 * agent is using it, so "who is where doing what" reads from text, not from tiny pixels.
 */
export function officeLabels(
	state: OfficeState,
	theme: OfficeTheme = defaultOfficeTheme(),
): Label[] {
	const { layout } = state
	const labels: Label[] = []
	const busy = new Set<string>()
	for (const a of state.actors) {
		const cell = layout.cells[a.cell]
		if (!cell || a.phase === "leaving") continue
		const selected = a.id === state.selected
		const y = cell.y + cell.h - 2
		const at = visiting(state, a)
		if (at) busy.add(at.station.id)
		const waiting = a.kind === "waiting"
		const verb = waiting ? VERBS.waiting : at ? at.station.label : VERBS[a.kind]
		const showVerb = layout.mode === "desk" && cell.w - Math.min(a.id.length, 8) - 1 >= 4
		const name = showVerb ? truncate(a.id, 8) : truncate(a.id, cell.w)
		labels.push({
			x: cell.x,
			y,
			width: name.length,
			text: name,
			color: a.color,
			bold: true,
			bg: selected ? theme.surfaceHi : undefined,
		})
		if (!showVerb) continue
		const room = cell.w - name.length - 1
		labels.push({
			x: cell.x + name.length + 1,
			y,
			width: room,
			text: verb.slice(0, room),
			color: waiting ? theme.accent : at ? theme.fg : theme.fgMuted,
			bold: waiting || at !== undefined,
		})
	}
	const last = layout.cells[layout.capacity - 1]
	if (state.overflow > 0 && last) {
		labels.push({
			x: last.x,
			y: last.y + last.h - 2,
			width: last.w,
			text: truncate(`+${state.overflow}`, last.w),
			color: theme.fgMuted,
			bold: false,
		})
	}
	if (layout.board) labels.push(...boardLines(state, layout.board, theme))
	for (const slot of layout.stations) {
		const { station, rect, hotkey } = slot
		const key = station.id === "door" ? "x" : hotkey > 0 ? String(hotkey) : ""
		const onBoard = rect === layout.board
		const tile = !onBoard && rect !== layout.door
		const label = key ? `${key} ${station.label}` : station.label
		const text = truncate(label, tile ? TILE_LABEL_MAX : Math.max(rect.w, 12))
		const lit = busy.has(station.id)
		// tiles on the right wall end their label at the tile's right edge, so it stays in the room
		const rightAligned = onBoard || (tile && rect.x > layout.w / 2)
		labels.push({
			// the board's chip sits on its bottom edge; everything else just under its slot
			x: rightAligned ? rect.x + rect.w - text.length : rect.x,
			y: onBoard ? rect.y + rect.h - 2 : rect.y + rect.h,
			width: text.length,
			text,
			color: lit ? theme.bg : theme.fg,
			bold: lit,
			bg: lit ? theme.accent : theme.surfaceHi,
		})
	}
	return labels
}
