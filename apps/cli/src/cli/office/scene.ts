/**
 * The office as plain data: room geometry, the characters and how they move. Pure: no renderer,
 * no clock. Time only advances through `stepOffice`, so every behaviour is reproducible.
 *
 * Coordinates are logical pixels (see pixels.ts); one terminal cell is 1 × 2 of them at scale 1.
 * An actor's position is the top-left corner of its 8 × 10 sprite. Every `y` and height of the
 * room's rectangles is even so text labels land on whole cell rows.
 */

import type { ActivityKind, AgentActivity, TodoItem } from "../../app/activity"
import { parseHex } from "../../core/colors"
import { ACCENT } from "../theme"
import { STATION_ANIM_MS, STATION_ART, STATION_SIZE } from "./sprites"
import type { Station } from "./stations"

export interface Rect {
	x: number
	y: number
	w: number
	h: number
}

export interface StationSlot {
	station: Station
	rect: Rect
	/** 1–9 selects the station from the keyboard; 0 = no key (the door has its own: `x`). */
	hotkey: number
}

export interface OfficeLayout {
	w: number
	h: number
	mode: "desk" | "compact"
	/** Desk cells, row-major; one agent sits in each. */
	cells: Rect[]
	capacity: number
	door: Rect | null
	board: Rect | null
	poster: Rect
	/** Board first, then the tiles in slot order, then the door. Only stations that got a place. */
	stations: StationSlot[]
}

export type Pose =
	| "idle"
	| "type"
	| "walk"
	| "raise"
	| "write"
	| "sip"
	| "dangle"
	/** handset at the ear */
	| "phone"
	/** holding something open at the chest: a book, a page, a map */
	| "read"
	/** pushing a broom (or a tool) side to side */
	| "sweep"
/** `building`: just arrived at its cell, setting up the desk (`Actor.desk` climbs to 1). */
export type Phase = "entering" | "building" | "home" | "trip" | "returning" | "leaving" | "dragged"
/**
 * Why an actor is at a station. `activity`: what it is doing belongs there (it leaves when that
 * changes); `timed`: a short visit; `sticky`: a prompt was delivered there and the agent stays
 * while it works on it.
 */
export type Visit = "none" | "activity" | "timed" | "sticky"

export interface Actor {
	id: string
	/** Shirt colour, 0xRRGGBB. */
	color: number
	/** Agent program; undefined = plain shell. */
	agent?: string
	kind: ActivityKind
	detail: string
	todos: TodoItem[]
	helpers: number
	/** When `kind` last changed, on the office clock (`OfficeState.time`). */
	since: number
	status: string
	task: string
	/** The desk cell this actor sits in. */
	cell: number
	/** How far its desk is set up, 0..1: there is no desk until its agent arrives and builds it. */
	desk: number
	x: number
	y: number
	/** Where the actor is walking to. */
	tx: number
	ty: number
	facing: 1 | -1
	phase: Phase
	tripStation: string
	/** `trip`: earliest time the actor may leave the station. `entering`: when it steps out of the door. */
	tripUntil: number
	pose: Pose
	frame: number
	frameAt: number
	/** Why the actor is at `tripStation` (`none` when it is not on a trip). */
	visit: Visit
	/** When the current trip began; visitors of one station queue up in this order. */
	tripSince: number
	/** When the actor reached its station, -1 while it is still walking there. */
	arrivedAt: number
	/** When the current visit started. */
	visitStart: number
	/** A sticky visit: the agent was seen working since the visit started. */
	seenBusy: boolean
	/** When `kind` or `detail` last changed, on the office clock. */
	changedAt: number
}

/** A message in flight between two desks. */
export interface Envelope {
	fromX: number
	fromY: number
	toX: number
	toY: number
	/** 0..1 */
	t: number
}

export interface OfficeState {
	layout: OfficeLayout
	/** In input order, plus actors still walking out of the door. */
	actors: Actor[]
	/** Agents that did not fit on a desk. */
	overflow: number
	envelopes: Envelope[]
	press: { actor: string; px: number; py: number } | null
	drag: { actor: string; px: number; py: number; inside: boolean } | null
	lastClick: { actor: string; time: number } | null
	selected: string
	hovered: string
	hoverStation: string
	/** The office clock in ms: the sum of every `stepOffice` dt. */
	time: number
}

export interface ActorInput {
	id: string
	/** `#rrggbb`; the accent when absent or malformed. */
	color?: string
	activity?: AgentActivity
	status?: string
	task?: string
}

/** What a speech bubble above an actor shows. */
export type BubbleKind = Exclude<ActivityKind, "shell" | "spawning" | "idle"> | "sleeping"

export const ACTOR_W = 8
export const ACTOR_H = 10

/** Walking speed in logical px per second. */
const SPEED = 28
/** An idle agent takes a coffee break after this long. */
const COFFEE_AFTER_MS = 45_000
/** An idle agent dozes off (shows a `z`) after this long. */
export const SLEEP_AFTER_MS = 60_000
export const MONITOR_BLINK_MS = 300
export const THINK_DOT_MS = 300
export const WAITING_BLINK_MS = 400
/** The board shows four agents' tasks at a time and turns the page this often. */
export const BOARD_PAGE_MS = 4000

const BOARD_STAY_MS = 2500
const STATION_STAY_MS = 1500
/** A prompted visit ends after this long without any activity change once the agent is quiet. */
const STICKY_QUIET_MS = 8000
/** A prompted visit never lasts longer than this. */
const STICKY_MAX_MS = 10 * 60_000
/** Visitors of one station stand this many px apart. */
const SPOT_STEP = 9
const MAX_LANES = 5
const MAX_LAPS = 4
const ENVELOPE_MS = 700
const MAX_ENVELOPES = 16
/** Agents appear one after another when several arrive at once. */
const ENTER_STAGGER_MS = 350
/** How long an agent takes to set up its desk on arrival. */
export const DESK_BUILD_MS = 1600

const MIN_W = 44
const MIN_H = 26
export const WALL_H = 12
/** Station tiles are square; a 2 px row for the label sits under each. */
const TILE = STATION_SIZE
const LABEL_ROW = 2
/** Side-column tiles are this far apart. */
const PITCH = TILE + LABEL_ROW
/** Where the floor's furniture starts: a 2 px gap under the wall. */
const FLOOR_Y = WALL_H + 2
/** Wall tiles stand clear of the wall's top edge, on the same line as the poster. */
const WALL_TILE_Y = 2
/** A label can be wider than its tile (10 characters under an 8 px one): a wall tile claims this much. */
const WALL_SPAN = 10
/** Wall tiles start this far apart, so neighbouring labels never touch whichever way they hang. */
const WALL_PITCH = TILE + 4
/** Desks keep this far from the side walls: the tile columns and their labels take that strip. */
export const DESK_INSET = 12

const FRAME_MS: Record<Pose, number> = {
	idle: 600,
	type: 150,
	walk: 160,
	raise: 400,
	write: 250,
	sip: 800,
	dangle: 200,
	phone: 500,
	read: 800,
	sweep: 250,
}

function clamp(n: number, lo: number, hi: number): number {
	return Math.max(lo, Math.min(hi, n))
}

function evenDown(n: number): number {
	return n - (n % 2)
}

/** `#rrggbb` → 0xRRGGBB, the accent when absent or malformed. */
function colorInt(hex: string | undefined): number {
	const c = (hex ? parseHex(hex) : null) ?? parseHex(ACCENT)
	return c ? (c.r << 16) | (c.g << 8) | c.b : 0xd6c9f9
}

/**
 * Lay the room out for a `w × h` logical-pixel canvas, or null when it is too small. Stations are
 * 8 × 8 tiles with a 2 px row under them for their label: two columns hugging the side walls,
 * then the wall either side of the chalkboard; stations that do not get a slot are left out. Desks
 * are 16 × 14; with more agents than that fits they shrink to 10 × 12 ("compact").
 */
export function layoutOffice(
	w: number,
	h: number,
	stations: readonly Station[],
	actorCount: number,
): OfficeLayout | null {
	if (w < MIN_W || h < MIN_H) return null

	const doorStation = stations.find((s) => s.id === "door")
	const boardStation = stations.find((s) => s.id === "board")
	const door: Rect | null = doorStation ? { x: w - 12, y: 0, w: 10, h: WALL_H } : null
	let board: Rect | null = null
	if (boardStation) {
		const bw = evenDown(clamp(Math.floor(w * 0.4), 22, 64))
		// the full wall height: four lines of tasks in text, plus its chip on the bottom edge
		board = { x: evenDown(Math.floor((w - bw) / 2)), y: 0, w: bw, h: WALL_H }
	}
	const poster: Rect = { x: 2, y: 2, w: 8, h: 8 }

	// Tile slots: the two side columns first (left, right, left, right, ...), then the wall.
	const slots: Rect[] = []
	for (let y = FLOOR_Y; y + PITCH <= h; y += PITCH) {
		slots.push({ x: 1, y, w: TILE, h: TILE })
		slots.push({ x: w - 1 - TILE, y, w: TILE, h: TILE })
	}
	const wallRun = (from: number, to: number): void => {
		for (let x = from; x + WALL_SPAN <= to; x += WALL_PITCH) {
			slots.push({ x, y: WALL_TILE_Y, w: TILE, h: TILE })
		}
	}
	const wallStart = poster.x + poster.w + 2
	const wallEnd = door ? door.x - 2 : w - 2
	if (board) {
		wallRun(wallStart, board.x - 2)
		// right of the board a label may hang 2 px left of its tile: keep that clear of the board too
		wallRun(board.x + board.w + 4, wallEnd)
	} else {
		wallRun(wallStart, wallEnd)
	}

	const placed: StationSlot[] = []
	for (const station of stations) {
		if (station.id === "door" || station.id === "board") continue
		const rect = slots[placed.length]
		if (!rect) break
		placed.push({ station, rect, hotkey: 0 })
	}
	const ordered: StationSlot[] = []
	if (boardStation && board) ordered.push({ station: boardStation, rect: board, hotkey: 0 })
	ordered.push(...placed)
	ordered.forEach((slot, i) => {
		slot.hotkey = i < 9 ? i + 1 : 0
	})
	if (doorStation && door) ordered.push({ station: doorStation, rect: door, hotkey: 0 })

	// Desk area between the tile columns, below the wall.
	const areaX = DESK_INSET
	const areaY = FLOOR_Y
	const areaW = w - 2 * DESK_INSET
	const areaH = h - areaY
	const fit = (cw: number, ch: number) => ({
		cols: Math.max(0, Math.floor(areaW / cw)),
		rows: Math.max(0, Math.floor(areaH / ch)),
	})
	const roomy = fit(16, 14)
	const desk = actorCount <= roomy.cols * roomy.rows
	const cw = desk ? 16 : 10
	const ch = desk ? 14 : 12
	const { cols, rows } = desk ? roomy : fit(cw, ch)
	const offX = evenDown(Math.floor((areaW - cols * cw) / 2))
	const offY = evenDown(Math.floor((areaH - rows * ch) / 2))
	const cells: Rect[] = []
	for (let r = 0; r < rows; r++) {
		for (let c = 0; c < cols; c++) {
			cells.push({ x: areaX + offX + c * cw, y: areaY + offY + r * ch, w: cw, h: ch })
		}
	}

	return {
		w,
		h,
		mode: desk ? "desk" : "compact",
		cells,
		capacity: cells.length,
		door,
		board,
		poster,
		stations: ordered,
	}
}

export function createOffice(layout: OfficeLayout): OfficeState {
	return {
		layout,
		actors: [],
		overflow: 0,
		envelopes: [],
		press: null,
		drag: null,
		lastClick: null,
		selected: "",
		hovered: "",
		hoverStation: "",
		time: 0,
	}
}

export function actorById(state: OfficeState, id: string): Actor | undefined {
	return state.actors.find((a) => a.id === id)
}

/** Where an actor sits: the top-left of its sprite when seated at desk `cell`. */
export function homeOf(layout: OfficeLayout, cell: number): { x: number; y: number } {
	const r = layout.cells[cell]
	if (!r) return { x: 0, y: 0 }
	return { x: r.x + 1, y: r.y }
}

/** Where an actor stands in the doorway. */
function doorSpot(layout: OfficeLayout): { x: number; y: number } | null {
	return layout.door ? { x: layout.door.x + 1, y: 2 } : null
}

function slotById(layout: OfficeLayout, id: string): StationSlot | undefined {
	return layout.stations.find((s) => s.station.id === id)
}

/** The tile (not the board or the door) a trip goes to, when it goes to one. */
function tileOf(layout: OfficeLayout, id: string): StationSlot | undefined {
	const slot = slotById(layout, id)
	return slot && slot.rect !== layout.board && slot.rect !== layout.door ? slot : undefined
}

/** Positions `anchor`, `anchor + 9`, `anchor - 9`, `anchor + 18`, … that keep a sprite on stage. */
function lineXs(anchor: number, max: number): number[] {
	const first = clamp(anchor, 0, max)
	const xs = [first]
	for (let j = 1; j < 64; j++) {
		const m = Math.ceil(j / 2)
		const x = first + (j % 2 === 1 ? m : -m) * SPOT_STEP
		if (x >= 0 && x <= max) xs.push(x)
	}
	return xs
}

/**
 * Where the `k`-th visitor (0-based, in order of arrival) of a tile, the door or a wall tile
 * stands. A side-column tile is used from beside it, on its room-facing side with the feet on its
 * base line, so the visit reads as using it; more visitors queue outward into the room with a
 * small y stagger. A wall tile is used from just under its label, in line with it; the door
 * spreads its visitors along x. Positions are distinct for the first several visitors.
 */
function spotAt(layout: OfficeLayout, slot: StationSlot, k: number): { x: number; y: number } {
	const r = slot.rect
	const maxX = Math.max(0, layout.w - ACTOR_W)
	if (r === layout.board || r === layout.door) {
		const xs = lineXs(r.x + 1, maxX)
		const lap = Math.floor(k / xs.length) % 2
		return { x: xs[k % xs.length] ?? 0, y: 10 + lap * 2 }
	}
	if (r.y < WALL_H) {
		const xs = lineXs(r.x, maxX)
		const lap = Math.floor(k / xs.length) % 2
		return { x: xs[k % xs.length] ?? 0, y: r.y + TILE + LABEL_ROW + lap * 2 }
	}
	const left = r.x < layout.w / 2
	const anchor = left ? r.x + TILE : r.x - ACTOR_W
	const room = left ? maxX - anchor : anchor
	const lanes = clamp(Math.floor(room / SPOT_STEP) + 1, 1, MAX_LANES)
	const lane = k % lanes
	const lap = Math.floor(k / lanes) % MAX_LAPS
	const x = left ? anchor + lane * SPOT_STEP : anchor - lane * SPOT_STEP
	const feet = r.y + TILE - ACTOR_H
	return { x: clamp(x, 0, maxX), y: Math.max(0, feet - (lane % 2) * 2 - lap * 4) }
}

/** The actors on their way to or at a station, in order of arrival. */
function visitorsOf(state: OfficeState, id: string): Actor[] {
	const list: { a: Actor; i: number }[] = []
	state.actors.forEach((a, i) => {
		if (a.phase === "trip" && a.tripStation === id) list.push({ a, i })
	})
	list.sort((p, q) => p.a.tripSince - q.a.tripSince || p.i - q.i)
	return list.map((p) => p.a)
}

/** Where an actor writes on the board: spread along it by desk, shifted along so none coincide. */
function boardSpotAt(
	board: Rect,
	visitors: readonly Actor[],
	upTo: Actor,
): { x: number; y: number } {
	const range = Math.max(1, board.w - 10)
	const taken: number[] = []
	let offset = 0
	for (const v of visitors) {
		const pref = (Math.max(0, v.cell) * 9) % range
		let chosen = pref
		search: for (const gap of [4, 1]) {
			for (let t = 0; t < range; t++) {
				const off = (pref + t) % range
				if (taken.every((o) => Math.abs(o - off) >= gap)) {
					chosen = off
					break search
				}
			}
		}
		taken.push(chosen)
		offset = chosen
		if (v === upTo) break
	}
	return { x: board.x + 2 + offset, y: 10 }
}

/** Where `actor` stands to use `slot`, given everyone else heading there. */
function spotFor(state: OfficeState, actor: Actor, slot: StationSlot): { x: number; y: number } {
	const visitors = visitorsOf(state, slot.station.id)
	if (slot.rect === state.layout.board) return boardSpotAt(slot.rect, visitors, actor)
	const k = Math.max(0, visitors.indexOf(actor))
	return spotAt(state.layout, slot, k)
}

/** Drop every reference the interaction state keeps to an actor that is gone. */
function forget(state: OfficeState, id: string): void {
	if (state.selected === id) state.selected = ""
	if (state.hovered === id) state.hovered = ""
	if (state.press?.actor === id) state.press = null
	if (state.drag?.actor === id) {
		state.drag = null
		state.hoverStation = ""
	}
	if (state.lastClick?.actor === id) state.lastClick = null
}

/** Make `actor` walk back to its desk. */
export function returnHome(state: OfficeState, actor: Actor): void {
	const home = homeOf(state.layout, actor.cell)
	actor.phase = "returning"
	actor.visit = "none"
	actor.tx = home.x
	actor.ty = home.y
}

/** Set a held actor down where the pointer is, kept inside the room. */
export function dropActor(state: OfficeState, actor: Actor, px: number, py: number): void {
	actor.x = clamp(px - ACTOR_W / 2, 0, Math.max(0, state.layout.w - ACTOR_W))
	actor.y = clamp(py - ACTOR_H / 2, 0, Math.max(0, state.layout.h - ACTOR_H))
}

/**
 * End the drag in progress. The held actor is set down where the pointer last was and keeps its
 * `dragged` phase: the caller decides where it goes next. Returns it.
 */
export function endDrag(state: OfficeState): Actor | undefined {
	const drag = state.drag
	if (!drag) return undefined
	state.drag = null
	state.press = null
	state.hoverStation = ""
	const actor = actorById(state, drag.actor)
	if (actor) dropActor(state, actor, drag.px, drag.py)
	return actor
}

function startTrip(
	state: OfficeState,
	actor: Actor,
	slot: StationSlot,
	visit: Visit,
	stayMs: number,
): void {
	actor.phase = "trip"
	actor.tripStation = slot.station.id
	actor.visit = visit
	actor.tripSince = state.time
	actor.arrivedAt = -1
	actor.visitStart = state.time
	actor.seenBusy = false
	const spot = spotFor(state, actor, slot)
	const walkMs = ((Math.abs(spot.x - actor.x) + Math.abs(spot.y - actor.y)) / SPEED) * 1000
	actor.tx = spot.x
	actor.ty = spot.y
	actor.tripUntil = state.time + walkMs + stayMs
}

/** Give every seated actor its own cell below `limit`; actors without a valid one take a free cell. */
function assignCells(state: OfficeState, limit: number): void {
	const taken = new Set<number>()
	const homeless: Actor[] = []
	for (const a of state.actors) {
		if (a.phase === "leaving") continue
		if (a.cell >= 0 && a.cell < limit && !taken.has(a.cell)) taken.add(a.cell)
		else homeless.push(a)
	}
	let next = 0
	for (const a of homeless) {
		while (taken.has(next)) next++
		a.cell = next
		taken.add(next)
	}
}

/** Point a walking-home actor at its (possibly new) desk; a seated one gets up and walks over. */
function retargetHome(state: OfficeState, a: Actor): void {
	if (
		a.phase !== "home" &&
		a.phase !== "building" &&
		a.phase !== "entering" &&
		a.phase !== "returning"
	)
		return
	const home = homeOf(state.layout, a.cell)
	if (a.tx === home.x && a.ty === home.y) return
	a.tx = home.x
	a.ty = home.y
	if (a.phase === "home" || a.phase === "building") a.phase = "returning"
}

/** Kinds in which an agent is not working on anything. */
function isQuiet(kind: ActivityKind): boolean {
	return kind === "idle" || kind === "waiting" || kind === "shell" || kind === "spawning"
}

function applyInput(state: OfficeState, a: Actor, input: ActorInput, now: number): void {
	const act = input.activity
	const kind = act?.kind ?? "spawning"
	const detail = act?.detail ?? ""
	if (kind !== a.kind || detail !== a.detail) a.changedAt = state.time
	a.color = colorInt(input.color)
	a.agent = act?.agent
	a.kind = kind
	a.detail = detail
	a.todos = act ? act.todos.map((t) => ({ ...t })) : []
	a.helpers = act?.helpers ?? 0
	// `since` is stamped with the wall clock; keep it on the office clock
	a.since = act ? state.time - Math.max(0, now - act.since) : state.time
	a.status = input.status ?? ""
	a.task = input.task ?? ""
	if (a.visit === "sticky" && !isQuiet(kind)) a.seenBusy = true
}

/**
 * Bring the cast in line with the current panes: add new agents at the door, drop vanished ones
 * at once, update the rest. `now` is `Date.now()`, the clock `AgentActivity.since` uses. Agents
 * keep the desk they were given; when more panes exist than there are desks the last desk shows
 * `+N` instead and the remaining panes have no character.
 */
export function syncActors(state: OfficeState, inputs: readonly ActorInput[], now: number): void {
	const cap = state.layout.capacity
	const limit = inputs.length > cap ? Math.max(0, cap - 1) : cap
	const shown = inputs.slice(0, limit)
	state.overflow = inputs.length - shown.length

	const existing = new Map(state.actors.map((a) => [a.id, a]))
	const listed = new Set<string>()
	const fresh: Actor[] = []
	const next: Actor[] = []
	for (const input of shown) {
		if (listed.has(input.id)) continue
		listed.add(input.id)
		let a = existing.get(input.id)
		if (!a) {
			a = {
				id: input.id,
				color: 0,
				kind: "spawning",
				detail: "",
				todos: [],
				helpers: 0,
				since: state.time,
				status: "",
				task: "",
				cell: -1,
				desk: 0,
				x: 0,
				y: 0,
				tx: 0,
				ty: 0,
				facing: 1,
				phase: "entering",
				tripStation: "",
				tripUntil: state.time,
				pose: "idle",
				frame: 0,
				frameAt: state.time,
				visit: "none",
				tripSince: state.time,
				arrivedAt: -1,
				visitStart: state.time,
				seenBusy: false,
				changedAt: state.time,
			}
			fresh.push(a)
		}
		applyInput(state, a, input, now)
		next.push(a)
	}
	// agents already on their way out finish leaving even though their pane is gone
	for (const a of state.actors) {
		if (!listed.has(a.id) && a.phase === "leaving") next.push(a)
	}
	for (const a of state.actors) {
		if (!next.includes(a)) forget(state, a.id)
	}
	state.actors = next

	assignCells(state, limit)
	const door = doorSpot(state.layout)
	fresh.forEach((a, i) => {
		const home = homeOf(state.layout, a.cell)
		const start = door ?? home
		a.x = start.x
		a.y = start.y
		a.tx = home.x
		a.ty = home.y
		a.tripUntil = state.time + i * ENTER_STAGGER_MS
	})
	for (const a of state.actors) retargetHome(state, a)
}

/**
 * Swap in a new room (window resized, desks added, stations switched on or off). Seated agents
 * snap to their new desks; anything mid-walk is re-pointed; agents that no longer fit are dropped
 * into the overflow. A visit carries on if its station is still there, wherever it moved to.
 */
export function relayout(state: OfficeState, layout: OfficeLayout): void {
	state.layout = layout
	const live = state.actors.filter((a) => a.phase !== "leaving")
	const total = live.length + state.overflow
	const limit = total > layout.capacity ? Math.max(0, layout.capacity - 1) : layout.capacity
	const kept = new Set(live.slice(0, limit))
	state.overflow = total - kept.size
	const door = doorSpot(layout)
	const remaining: Actor[] = []
	for (const a of state.actors) {
		if (a.phase === "leaving" ? door !== null : kept.has(a)) remaining.push(a)
		else forget(state, a.id)
	}
	state.actors = remaining
	assignCells(state, limit)

	for (const a of state.actors) {
		if (a.phase === "dragged") continue
		const home = homeOf(layout, a.cell)
		switch (a.phase) {
			case "home":
			case "building":
				a.x = home.x
				a.y = home.y
				a.tx = home.x
				a.ty = home.y
				break
			case "leaving":
				if (door) {
					a.tx = door.x
					a.ty = door.y
				}
				break
			case "trip":
				// `stepActor` re-aims a visitor at its station's spot every step
				if (!slotById(layout, a.tripStation)) returnHome(state, a)
				break
			default:
				a.tx = home.x
				a.ty = home.y
		}
		a.x = clamp(a.x, 0, Math.max(0, layout.w - ACTOR_W))
		a.y = clamp(a.y, 0, Math.max(0, layout.h - ACTOR_H))
	}
}

/** Which bubble floats over an actor right now, if any. */
export function bubbleFor(a: Actor, time: number): BubbleKind | null {
	if (a.phase === "dragged") return null
	switch (a.kind) {
		case "shell":
		case "spawning":
			return null
		case "idle":
			return time - a.since >= SLEEP_AFTER_MS ? "sleeping" : null
		default:
			return a.kind
	}
}

function crossed(prev: number, next: number, period: number): boolean {
	return Math.floor(prev / period) !== Math.floor(next / period)
}

/** Whether `a` stands at its spot at a tile (not the board or the door): the tile reacts. */
function usingTile(layout: OfficeLayout, a: Actor): boolean {
	return (
		a.phase === "trip" &&
		a.x === a.tx &&
		a.y === a.ty &&
		tileOf(layout, a.tripStation) !== undefined
	)
}

/** True when something that animates on the office clock (not through movement) changed look. */
function clockTicked(state: OfficeState, prev: number): boolean {
	const next = state.time
	const desk = state.layout.mode === "desk"
	const board = state.layout.board !== null
	const stationFrame = crossed(prev, next, STATION_ANIM_MS)
	for (const a of state.actors) {
		if (desk && (a.kind === "editing" || a.kind === "running")) {
			if (crossed(prev, next, MONITOR_BLINK_MS)) return true
		}
		if (a.phase === "building") return true
		const bubble = bubbleFor(a, next)
		if (bubble !== bubbleFor(a, prev)) return true
		if (bubble === "thinking" && crossed(prev, next, THINK_DOT_MS)) return true
		if (bubble === "waiting" && crossed(prev, next, WAITING_BLINK_MS)) return true
		if (stationFrame && usingTile(state.layout, a)) return true
	}
	if (board && state.actors.length > 4 && crossed(prev, next, BOARD_PAGE_MS)) return true
	return false
}

const TESTS_RE = /\b(test|tests|jest|vitest|pytest|spec)\b|\b(bun|cargo|go|npm) test\b/i
const COMMIT_RE = /\bgit (commit|push)\b|\bcommit/i
const REVIEW_RE = /\breview|\bgit diff\b/i
/** Kinds whose detail is a file name, a search pattern or a host, not a description of the work. */
const LITERAL_DETAIL: Partial<Record<ActivityKind, true>> = {
	editing: true,
	reading: true,
	searching: true,
	browsing: true,
}

/**
 * The station an agent's current activity belongs at, or null to sit at its desk. Plain shells
 * have none, and a rule only applies when its station is placed in the room. First match wins:
 * planning → board, waiting for you → megaphone (it is calling you), a tests / commit / review
 * command → tests / ship / review, idle for 45 s → coffee. `idleForMs` is how long the kind has
 * lasted.
 */
export function stationFor(
	actor: Pick<Actor, "agent" | "kind" | "detail">,
	layout: OfficeLayout,
	idleForMs: number,
): string | null {
	if (actor.agent === undefined) return null
	const candidates: (string | null)[] = [
		actor.kind === "planning" ? "board" : null,
		actor.kind === "waiting" ? "megaphone" : null,
	]
	if (!LITERAL_DETAIL[actor.kind]) {
		candidates.push(
			TESTS_RE.test(actor.detail) ? "tests" : null,
			COMMIT_RE.test(actor.detail) ? "ship" : null,
			REVIEW_RE.test(actor.detail) ? "review" : null,
		)
	}
	candidates.push(actor.kind === "idle" && idleForMs >= COFFEE_AFTER_MS ? "coffee" : null)
	for (const id of candidates) {
		if (id !== null && slotById(layout, id)) return id
	}
	return null
}

function wantedSlot(state: OfficeState, a: Actor): StationSlot | undefined {
	const id = stationFor(a, state.layout, state.time - a.since)
	return id === null ? undefined : slotById(state.layout, id)
}

/** A sticky visit ends once the agent is quiet again, or after the hard cap. */
function stickyDone(a: Actor, time: number): boolean {
	if (time - a.visitStart >= STICKY_MAX_MS) return true
	if (!isQuiet(a.kind) || time - a.arrivedAt < STATION_STAY_MS) return false
	return a.seenBusy || time - Math.max(a.changedAt, a.visitStart) >= STICKY_QUIET_MS
}

/** The visit is over: go where the activity says (staying put when it is here), else home. */
function moveOn(state: OfficeState, a: Actor): void {
	const slot = wantedSlot(state, a)
	if (!slot) returnHome(state, a)
	else if (slot.station.id === a.tripStation) {
		a.visit = "activity"
		a.tripUntil = state.time
	} else startTrip(state, a, slot, "activity", BOARD_STAY_MS)
}

/** An actor standing at its station: decide whether the visit goes on. */
function stepVisit(state: OfficeState, a: Actor): void {
	const time = state.time
	if (a.arrivedAt < 0) a.arrivedAt = time
	if (a.visit === "sticky") {
		if (!stickyDone(a, time)) return
	} else if (time < a.tripUntil) return
	moveOn(state, a)
}

function poseOf(state: OfficeState, a: Actor): Pose {
	if (a.phase === "dragged") return "dangle"
	if (a.phase === "entering" && state.time < a.tripUntil) return "idle"
	if (a.x !== a.tx || a.y !== a.ty) return "walk"
	// setting up the desk: working a tool side to side
	if (a.phase === "building") return "sweep"
	if (a.phase === "trip") {
		// at a tile the agent does what the tile is for; at the board it writes, at the door it waits
		const tile = tileOf(state.layout, a.tripStation)
		if (tile) return STATION_ART[tile.station.icon].pose
		return a.tripStation === "board" ? "write" : "idle"
	}
	switch (a.kind) {
		case "waiting":
			return "raise"
		case "editing":
		case "running":
		case "messaging":
		case "planning":
			return "type"
		default:
			return "idle"
	}
}

/** Walk `budget` px toward the target: x first, then y (leaving agents go up the aisle first). */
function walk(a: Actor, budget: number, yFirst: boolean): void {
	let left = budget
	for (let pass = 0; pass < 2 && left > 0; pass++) {
		const vertical = yFirst ? pass === 0 : pass === 1
		const from = vertical ? a.y : a.x
		const to = vertical ? a.ty : a.tx
		const delta = to - from
		if (delta === 0) continue
		const dist = Math.abs(delta)
		const step = Math.min(dist, left)
		const dir = delta > 0 ? 1 : -1
		const value = step === dist ? to : from + dir * step
		if (vertical) a.y = value
		else {
			a.x = value
			a.facing = dir
		}
		left -= step
	}
}

/** An actor at a tile turns to face it; one right in front of it keeps the way it was looking. */
function faceTile(state: OfficeState, a: Actor): void {
	const tile = tileOf(state.layout, a.tripStation)
	if (!tile) return
	const dx = tile.rect.x + tile.rect.w / 2 - (a.x + ACTOR_W / 2)
	if (dx !== 0) a.facing = dx > 0 ? 1 : -1
}

/** Move one actor forward by `dt` ms; true when it has finished leaving and should be removed. */
function stepActor(state: OfficeState, a: Actor, dt: number): boolean {
	const time = state.time
	if (a.phase !== "dragged") {
		if (a.phase === "trip") {
			// other visitors come and go: keep to this actor's own spot
			const slot = slotById(state.layout, a.tripStation)
			if (slot) {
				const spot = spotFor(state, a, slot)
				a.tx = spot.x
				a.ty = spot.y
			} else returnHome(state, a)
		}
		const waiting = a.phase === "entering" && time < a.tripUntil
		if (!waiting) walk(a, (SPEED * dt) / 1000, a.phase === "leaving")
		const arrived = a.x === a.tx && a.y === a.ty
		switch (a.phase) {
			case "entering":
			case "returning":
				if (arrived && !waiting) {
					// no desk yet: set one up first (compact cells have no desk to build)
					if (a.desk < 1 && state.layout.mode === "desk") a.phase = "building"
					else {
						a.desk = 1
						a.phase = "home"
					}
				}
				break
			case "building":
				a.desk = Math.min(1, a.desk + dt / DESK_BUILD_MS)
				if (a.desk >= 1) a.phase = "home"
				break
			case "leaving":
				if (arrived) return true
				break
			case "trip":
				if (a.visit === "sticky" && !isQuiet(a.kind)) a.seenBusy = true
				if (arrived) {
					faceTile(state, a)
					stepVisit(state, a)
				}
				break
			case "home": {
				const slot = wantedSlot(state, a)
				if (slot) startTrip(state, a, slot, "activity", BOARD_STAY_MS)
				break
			}
		}
	}
	const pose = poseOf(state, a)
	if (pose !== a.pose) {
		a.pose = pose
		a.frame = 0
		a.frameAt = time
	} else {
		const period = FRAME_MS[pose]
		const late = time - a.frameAt
		if (late >= period) {
			a.frame = a.frame === 0 ? 1 : 0
			a.frameAt = time - (late % period)
		}
	}
	return false
}

/**
 * Advance the office by `dtMs`. True when anything moved, changed pose or animated, so the caller
 * must redraw; false while the scene is standing still.
 */
export function stepOffice(state: OfficeState, dtMs: number): boolean {
	const dt = Math.max(0, dtMs)
	if (dt === 0) return false
	const prev = state.time
	state.time = prev + dt
	let dirty = false
	const gone: Actor[] = []
	for (const a of state.actors) {
		const { x, y, pose, frame, facing } = a
		if (stepActor(state, a, dt)) gone.push(a)
		if (x !== a.x || y !== a.y || pose !== a.pose || frame !== a.frame || facing !== a.facing) {
			dirty = true
		}
	}
	if (gone.length > 0) {
		state.actors = state.actors.filter((a) => !gone.includes(a))
		for (const a of gone) forget(state, a.id)
		dirty = true
	}
	if (state.envelopes.length > 0) {
		for (const e of state.envelopes) e.t += dt / ENVELOPE_MS
		state.envelopes = state.envelopes.filter((e) => e.t < 1)
		dirty = true
	}
	return dirty || clockTicked(state, prev)
}

/** Fly an envelope from one desk to another. Ignored unless both are on stage. */
export function sendEnvelope(state: OfficeState, from: string, to: string): void {
	const a = actorById(state, from)
	const b = actorById(state, to)
	if (!a || !b || a === b) return
	if (state.envelopes.length >= MAX_ENVELOPES) state.envelopes.shift()
	state.envelopes.push({
		fromX: Math.round(a.x) + ACTOR_W / 2,
		fromY: Math.round(a.y) + 2,
		toX: Math.round(b.x) + ACTOR_W / 2,
		toY: Math.round(b.y) + 2,
		t: 0,
	})
}

/**
 * Send an actor to a station. A station that sends a prompt (tests, save, review, the board, a
 * custom prompt) keeps its agent there while it works on what was sent: it leaves once the agent
 * is quiet again (see `stickyDone`). Any other station is a 1.5 s visit. Either way, when the
 * visit ends the actor's activity may send it on to another station. `_now` is unused: visits run
 * on the office clock.
 */
export function sendToStation(
	state: OfficeState,
	actor: string,
	station: string,
	_now?: number,
): void {
	const a = actorById(state, actor)
	const slot = slotById(state.layout, station)
	if (!a || !slot || a.phase === "leaving") return
	if (state.drag?.actor === a.id) endDrag(state)
	const sticky = slot.station.action === "prompt" && a.agent !== undefined
	startTrip(state, a, slot, sticky ? "sticky" : "timed", sticky ? 0 : STATION_STAY_MS)
}

/** Make an actor walk out of the door and vanish; without a door it vanishes at once. */
export function leave(state: OfficeState, actor: string): void {
	const a = actorById(state, actor)
	if (!a || a.phase === "leaving") return
	const door = doorSpot(state.layout)
	if (!door) {
		state.actors = state.actors.filter((x) => x !== a)
		forget(state, a.id)
		return
	}
	if (state.drag?.actor === a.id) endDrag(state)
	if (state.press?.actor === a.id) state.press = null
	a.phase = "leaving"
	a.tx = door.x
	a.ty = door.y
}

/** The topmost actor whose 8 × 10 box contains the point. */
export function actorAt(state: OfficeState, px: number, py: number): Actor | undefined {
	let best: Actor | undefined
	for (const a of state.actors) {
		if (a.phase === "dragged" || a.phase === "leaving") continue
		const x = Math.round(a.x)
		const y = Math.round(a.y)
		if (px < x || px >= x + ACTOR_W || py < y || py >= y + ACTOR_H) continue
		if (!best || y >= Math.round(best.y)) best = a
	}
	return best
}

/**
 * The station under the point. Each station answers for its rect grown by 1 px, so the gaps
 * between them still hit; a tile also answers for the 2 px row its label sits in, so pointing at
 * the label means the tile (a cell's pointer reads its lower pixel row, which is the label's, and
 * which in a column would otherwise belong to the tile below). Where margins meet, the station
 * placed first (the upper one) wins.
 */
export function stationAt(state: OfficeState, px: number, py: number): StationSlot | undefined {
	const { layout } = state
	return layout.stations.find((s) => {
		const r = s.rect
		const labelled = r !== layout.board && r !== layout.door
		return (
			px >= r.x - 1 &&
			px < r.x + r.w + 1 &&
			py >= r.y - 1 &&
			py < r.y + r.h + (labelled ? LABEL_ROW : 1)
		)
	})
}

/** Index of the desk cell containing the point, -1 when there is none. */
export function cellAt(state: OfficeState, px: number, py: number): number {
	return state.layout.cells.findIndex(
		(c) => px >= c.x && px < c.x + c.w && py >= c.y && py < c.y + c.h,
	)
}
