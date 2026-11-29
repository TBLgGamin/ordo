import { describe, expect, test } from "bun:test"
import type { ActivityKind, AgentActivity } from "../src/app/activity"
import { defaultOfficeTheme, drawOffice, officeLabels } from "../src/cli/office/draw"
import { describeDrop, pointer } from "../src/cli/office/pointer"
import {
	type ActorInput,
	actorAt,
	bubbleFor,
	cellAt,
	createOffice,
	layoutOffice,
	leave,
	type OfficeLayout,
	type OfficeState,
	type Rect,
	relayout,
	returnHome,
	SLEEP_AFTER_MS,
	sendEnvelope,
	sendToStation,
	stationAt,
	stationFor,
	stepOffice,
	syncActors,
} from "../src/cli/office/scene"
import { STATION_ANIM_MS, STATION_ART } from "../src/cli/office/sprites"
import {
	DEFAULT_PAIR_PROMPT,
	DEFAULT_STATIONS,
	STATION_LIBRARY,
	type Station,
} from "../src/cli/office/stations"
import { createCanvas } from "../src/cli/pixels"
import { ACCENT } from "../src/cli/theme"

const NOW = 1_000_000

function activity(kind: ActivityKind, over: Partial<AgentActivity> = {}): AgentActivity {
	return { kind, detail: "", agent: "claude", todos: [], helpers: 0, since: NOW, ...over }
}

function input(id: string, kind: ActivityKind = "thinking", over: Partial<ActorInput> = {}) {
	return { id, color: "#c6e7f7", activity: activity(kind), ...over } satisfies ActorInput
}

function room(
	w: number,
	h: number,
	count: number,
	stations: readonly Station[] = DEFAULT_STATIONS,
) {
	const layout = layoutOffice(w, h, stations, count)
	if (!layout) throw new Error("room too small")
	return layout
}

/** Step until every actor is home (or give up after 30 s). */
function settle(state: OfficeState): void {
	for (let i = 0; i < 2000 && state.actors.some((a) => a.phase !== "home"); i++) {
		stepOffice(state, 16)
	}
}

function overlaps(a: Rect, b: Rect): boolean {
	return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
}

function actor(state: OfficeState, id: string) {
	const a = state.actors.find((x) => x.id === id)
	if (!a) throw new Error(`no actor ${id}`)
	return a
}

describe("layoutOffice", () => {
	test("is null below 44 × 26 and exists at exactly that size", () => {
		expect(layoutOffice(43, 44, DEFAULT_STATIONS, 1)).toBeNull()
		expect(layoutOffice(64, 25, DEFAULT_STATIONS, 1)).toBeNull()
		expect(layoutOffice(44, 26, DEFAULT_STATIONS, 1)).not.toBeNull()
	})

	test("64 × 44 puts six stations in the two side columns, 8 px tiles ten pixels apart", () => {
		const layout = room(64, 44, 3)
		const at = (id: string) => layout.stations.find((s) => s.station.id === id)
		expect(layout.stations.map((s) => s.station.id)).toEqual([
			"board",
			"coffee",
			"tests",
			"megaphone",
			"ship",
			"review",
			"lint",
			"door",
		])
		for (const id of ["docs", "plan", "summary"]) expect(at(id)).toBeUndefined()
		// left, right, left, right down the two columns, hugging the walls; 8 px of tile and a
		// 2 px row for its label make the pitch
		expect(at("coffee")?.rect).toEqual({ x: 1, y: 14, w: 8, h: 8 })
		expect(at("tests")?.rect).toEqual({ x: 55, y: 14, w: 8, h: 8 })
		expect(at("megaphone")?.rect).toEqual({ x: 1, y: 24, w: 8, h: 8 })
		expect(at("ship")?.rect).toEqual({ x: 55, y: 24, w: 8, h: 8 })
		expect(at("review")?.rect).toEqual({ x: 1, y: 34, w: 8, h: 8 })
		expect(at("lint")?.rect).toEqual({ x: 55, y: 34, w: 8, h: 8 })
	})

	test("hotkeys count board, then the tiles in slot order; the door has none", () => {
		const layout = room(64, 44, 3)
		expect(layout.stations.map((s) => [s.station.id, s.hotkey])).toEqual([
			["board", 1],
			["coffee", 2],
			["tests", 3],
			["megaphone", 4],
			["ship", 5],
			["review", 6],
			["lint", 7],
			["door", 0],
		])
	})

	test("only the first nine stations get a key", () => {
		const layout = room(200, 80, 3, STATION_LIBRARY)
		const keys = layout.stations.map((s) => s.hotkey)
		expect(keys.filter((k) => k > 0).sort()).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9])
		expect(layout.stations.find((s) => s.station.id === "board")?.hotkey).toBe(1)
		expect(layout.stations.find((s) => s.station.id === "door")?.hotkey).toBe(0)
		// the tenth tile and everything after it have none
		const tiles = layout.stations.filter((s) => s.station.id !== "board" && s.station.id !== "door")
		expect(tiles.slice(8).every((s) => s.hotkey === 0)).toBe(true)
	})

	test("without a board or door the layout has neither and the first tile takes key 1", () => {
		const layout = room(
			64,
			44,
			3,
			DEFAULT_STATIONS.filter((s) => s.id !== "board" && s.id !== "door"),
		)
		expect(layout.board).toBeNull()
		expect(layout.door).toBeNull()
		expect(layout.stations[0]?.station.id).toBe("coffee")
		expect(layout.stations[0]?.hotkey).toBe(1)
	})

	test("tiles that do not fit in the side columns stand on the wall, either side of the board", () => {
		const layout = room(120, 44, 3)
		const tiles = layout.stations.filter((s) => s.station.id !== "board" && s.station.id !== "door")
		// three rows in each side column fill six slots; the rest go on the wall
		expect(tiles.map((s) => s.station.id)).toEqual([
			"coffee",
			"tests",
			"megaphone",
			"ship",
			"review",
			"lint",
			"docs",
			"plan",
			"summary",
		])
		const wall = tiles.filter((s) => s.rect.y < 12)
		const board = layout.board ?? { x: 0, y: 0, w: 0, h: 0 }
		// two to the left of the board, one to the right, 12 px apart and clear of it, 2 px down
		expect(wall.map((s) => s.rect)).toEqual([
			{ x: 12, y: 2, w: 8, h: 8 },
			{ x: 24, y: 2, w: 8, h: 8 },
			{ x: board.x + board.w + 4, y: 2, w: 8, h: 8 },
		])
		for (const s of wall) expect(overlaps(s.rect, board)).toBe(false)
	})

	test("the stations the room has a slot for: more of them than 12 px tiles ever fitted", () => {
		const many: Station[] = Array.from({ length: 30 }, (_, i) => ({
			id: `extra${i}`,
			label: `extra ${i}`,
			icon: "note",
			action: "prompt",
			prompt: "x",
		}))
		const chrome = DEFAULT_STATIONS.filter((s) => s.id === "board" || s.id === "door")
		const tiles = (w: number, h: number) =>
			room(w, h, 3, [...chrome, ...many]).stations.filter((s) => s.station.id.startsWith("extra"))
				.length
		expect(tiles(44, 26)).toBe(2)
		expect(tiles(64, 44)).toBe(6)
		expect(tiles(88, 44)).toBe(8)
		expect(tiles(120, 44)).toBe(9)
		expect(tiles(120, 60)).toBe(11)
		expect(tiles(200, 80)).toBe(20)
		// the whole library of 14 tiles, the board and the door fit a roomy window
		expect(room(200, 80, 3, STATION_LIBRARY).stations).toHaveLength(STATION_LIBRARY.length)
		// a station without a slot is left out, not squeezed in
		const small = room(64, 44, 3, STATION_LIBRARY)
		expect(small.stations.find((s) => s.station.id === "summary")).toBeUndefined()
	})

	test("side tiles keep to the 8 px grid: x hugs the wall, y steps by ten, the label row fits", () => {
		for (const [w, h] of [
			[44, 26],
			[64, 44],
			[88, 44],
			[120, 60],
			[200, 80],
		] as const) {
			const side = room(w, h, 0, STATION_LIBRARY).stations.filter((s) => s.rect.y >= 14)
			expect(side.length).toBeGreaterThan(0)
			for (const s of side) {
				expect(s.rect).toMatchObject({ w: 8, h: 8 })
				expect(s.rect.x).toBe(s.rect.x < w / 2 ? 1 : w - 9)
				expect((s.rect.y - 14) % 10).toBe(0)
				// the 2 px label row under the tile is on stage too
				expect(s.rect.y + 10).toBeLessThanOrEqual(h)
			}
		}
	})

	test("desks give way to compact cells exactly when the agents no longer fit", () => {
		const desk = room(64, 44, 4)
		expect(desk.mode).toBe("desk")
		expect(desk.capacity).toBe(4)
		expect(desk.cells.every((c) => c.w === 16 && c.h === 14)).toBe(true)

		const compact = room(64, 44, 5)
		expect(compact.mode).toBe("compact")
		expect(compact.capacity).toBe(8)
		expect(compact.cells.every((c) => c.w === 10 && c.h === 12)).toBe(true)
	})

	test("the desk area widens with the narrower tile columns and stays clear of them", () => {
		for (const w of [64, 88, 120]) {
			const layout = room(w, 44, 3)
			const first = layout.cells[0]
			const last = layout.cells[layout.cells.length - 1]
			// tiles and their labels take the 12 px strips at either wall
			expect(first?.x).toBeGreaterThanOrEqual(12)
			expect((last?.x ?? 0) + (last?.w ?? 0)).toBeLessThanOrEqual(w - 12)
		}
		// 88 wide: four desks across (three when tiles were 12 px)
		expect(room(88, 44, 3).cells.filter((c) => c.y === 14)).toHaveLength(4)
	})

	test("no tile, board, door, poster or desk overlaps another; every y and height is even", () => {
		for (const [w, h] of [
			[44, 26],
			[64, 44],
			[88, 44],
			[120, 60],
			[200, 80],
		] as const) {
			for (const count of [0, 3, 12]) {
				const layout = room(w, h, count, STATION_LIBRARY)
				const rects: { name: string; rect: Rect }[] = [
					...layout.stations.map((s) => ({ name: s.station.id, rect: s.rect })),
					...layout.cells.map((rect, i) => ({ name: `cell${i}`, rect })),
					{ name: "poster", rect: layout.poster },
				]
				for (const { rect } of rects) {
					expect(rect.y % 2).toBe(0)
					expect(rect.h % 2).toBe(0)
					expect(rect.x).toBeGreaterThanOrEqual(0)
					expect(rect.x + rect.w).toBeLessThanOrEqual(w)
					expect(rect.y + rect.h).toBeLessThanOrEqual(h)
				}
				for (let i = 0; i < rects.length; i++) {
					for (let j = i + 1; j < rects.length; j++) {
						const p = rects[i]
						const q = rects[j]
						if (p && q)
							expect([w, h, count, p.name, q.name, overlaps(p.rect, q.rect)]).toEqual([
								w,
								h,
								count,
								p.name,
								q.name,
								false,
							])
					}
				}
			}
		}
	})

	test("a label of up to ten characters under a tile never reaches a neighbour, the board or a desk", () => {
		// a tile's label hangs toward the room's centre: right from the left half, left from the right
		const hung = (rect: Rect, w: number): Rect => ({
			x: rect.x > w / 2 ? rect.x + rect.w - 10 : rect.x,
			y: rect.y,
			w: 10,
			h: rect.h + 2,
		})
		for (const [w, h] of [
			[44, 26],
			[64, 44],
			[88, 44],
			[120, 60],
			[200, 80],
		] as const) {
			for (const stations of [STATION_LIBRARY, STATION_LIBRARY.filter((s) => s.id !== "board")]) {
				const layout = room(w, h, 6, stations)
				const tiles = layout.stations.filter(
					(s) => s.rect !== layout.board && s.rect !== layout.door,
				)
				const others = [
					...layout.cells,
					layout.poster,
					...(layout.board ? [layout.board] : []),
					...(layout.door ? [layout.door] : []),
				]
				tiles.forEach((s, i) => {
					const mine = hung(s.rect, w)
					expect(mine.x).toBeGreaterThanOrEqual(0)
					expect(mine.x + mine.w).toBeLessThanOrEqual(w)
					for (const other of others)
						expect([s.station.id, overlaps(mine, other)]).toEqual([s.station.id, false])
					for (const t of tiles.slice(i + 1)) {
						expect([s.station.id, t.station.id, overlaps(mine, hung(t.rect, w))]).toEqual([
							s.station.id,
							t.station.id,
							false,
						])
					}
				})
			}
		}
	})
})

describe("syncActors", () => {
	test("adds agents at the door in input order, each with its own desk", () => {
		const layout = room(88, 44, 3)
		const state = createOffice(layout)
		syncActors(state, [input("a"), input("b"), input("c")], NOW)
		expect(state.actors.map((a) => a.id)).toEqual(["a", "b", "c"])
		expect(state.actors.map((a) => a.cell)).toEqual([0, 1, 2])
		const door = layout.door
		for (const a of state.actors) {
			expect(a.phase).toBe("entering")
			expect(a.x).toBe((door?.x ?? 0) + 1)
			expect(a.y).toBe(2)
		}
		expect(state.overflow).toBe(0)
	})

	test("an agent with no activity yet is spawning; its colour falls back to the accent", () => {
		const state = createOffice(room(88, 44, 2))
		syncActors(state, [{ id: "a" }, { id: "b", color: "not a colour" }, input("c")], NOW)
		expect(actor(state, "a").kind).toBe("spawning")
		const accent = Number.parseInt(ACCENT.slice(1), 16)
		expect(actor(state, "a").color).toBe(accent)
		expect(actor(state, "b").color).toBe(accent)
		expect(actor(state, "c").color).toBe(0xc6e7f7)
	})

	test("vanished agents are removed at once", () => {
		const state = createOffice(room(88, 44, 3))
		syncActors(state, [input("a"), input("b"), input("c")], NOW)
		state.selected = "b"
		syncActors(state, [input("a"), input("c")], NOW)
		expect(state.actors.map((a) => a.id)).toEqual(["a", "c"])
		expect(state.selected).toBe("")
	})

	test("agents keep their desk when a neighbour leaves, and the next arrival takes the free one", () => {
		const state = createOffice(room(88, 44, 4))
		syncActors(state, [input("a"), input("b"), input("c")], NOW)
		syncActors(state, [input("a"), input("c")], NOW)
		expect(actor(state, "c").cell).toBe(2)
		syncActors(state, [input("a"), input("c"), input("d")], NOW)
		expect(actor(state, "d").cell).toBe(1)
	})

	test("more panes than desks: the last desk is reserved for +N and the rest have no character", () => {
		const ids = ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"]
		const layout = room(64, 44, ids.length)
		expect(layout.capacity).toBe(8)
		const state = createOffice(layout)
		syncActors(
			state,
			ids.map((id) => input(id)),
			NOW,
		)
		expect(state.actors.map((a) => a.id)).toEqual(["a", "b", "c", "d", "e", "f", "g"])
		expect(state.overflow).toBe(3)
		expect(new Set(state.actors.map((a) => a.cell)).size).toBe(7)
		expect(state.actors.every((a) => a.cell < 7)).toBe(true)

		// panes that no longer overflow come back
		syncActors(
			state,
			ids.slice(0, 8).map((id) => input(id)),
			NOW,
		)
		expect(state.actors).toHaveLength(8)
		expect(state.overflow).toBe(0)
	})

	test("an agent that is walking out finishes leaving even after its pane is gone", () => {
		const state = createOffice(room(88, 44, 2))
		syncActors(state, [input("a"), input("b")], NOW)
		settle(state)
		leave(state, "a")
		syncActors(state, [input("b")], NOW)
		expect(state.actors.map((x) => x.id).sort()).toEqual(["a", "b"])
		expect(actor(state, "a").phase).toBe("leaving")
		for (let i = 0; i < 600; i++) stepOffice(state, 16)
		expect(state.actors.map((x) => x.id)).toEqual(["b"])
	})

	test("the wall-clock `since` is converted onto the office clock", () => {
		const state = createOffice(room(88, 44, 1))
		stepOffice(state, 5000)
		syncActors(
			state,
			[input("a", "idle", { activity: activity("idle", { since: NOW - 30_000 }) })],
			NOW,
		)
		expect(state.time - actor(state, "a").since).toBe(30_000)
	})
})

describe("stepOffice", () => {
	test("an entering agent walks along the wall, then down to its desk, and the scene settles", () => {
		const layout = room(64, 44, 1)
		const state = createOffice(layout)
		syncActors(state, [input("a", "idle")], NOW)
		const a = actor(state, "a")
		const start = a.x
		const home = layout.cells[0]
		expect(home).toBeDefined()

		// one second at 28 px/s, x first
		for (let i = 0; i < 10; i++) expect(stepOffice(state, 100)).toBe(true)
		expect(a.x).toBeCloseTo(start - 28, 5)
		expect(a.y).toBe(2)
		expect(a.facing).toBe(-1)
		expect(a.pose).toBe("walk")

		let dirty = true
		let steps = 0
		while (dirty && steps++ < 1000) dirty = stepOffice(state, 16)
		expect(a.phase).toBe("home")
		expect([a.x, a.y]).toEqual([(home?.x ?? 0) + 1, home?.y ?? 0])
		expect(a.pose).toBe("idle")
		// standing still: nothing to redraw between animation frames
		expect(stepOffice(state, 1)).toBe(false)
		expect(stepOffice(state, 0)).toBe(false)
	})

	test("agents that arrive together step out one after another", () => {
		const state = createOffice(room(88, 44, 3))
		syncActors(state, [input("a"), input("b"), input("c")], NOW)
		stepOffice(state, 100)
		expect(actor(state, "a").x).toBeLessThan(actor(state, "b").x)
		expect(actor(state, "b").x).toBe(actor(state, "c").x)
		settle(state)
		expect(state.actors.every((x) => x.phase === "home")).toBe(true)
	})

	test("a planning agent walks to the board, writes, and returns once the work changes", () => {
		const layout = room(88, 44, 2)
		const state = createOffice(layout)
		syncActors(state, [input("a", "planning"), input("b")], NOW)
		const a = actor(state, "a")
		const board = layout.board
		const home = { x: a.tx, y: a.ty }
		settle(state)
		// settle() stops as soon as everyone is home; the planning agent leaves on the next step
		stepOffice(state, 16)
		expect(a.phase).toBe("trip")
		expect(a.tripStation).toBe("board")
		expect(board).not.toBeNull()
		for (let i = 0; i < 1000 && (a.x !== a.tx || a.y !== a.ty); i++) stepOffice(state, 16)
		expect(a.y).toBe(10)
		expect(a.x).toBeGreaterThanOrEqual((board?.x ?? 0) + 2)
		expect(a.x + 8).toBeLessThanOrEqual((board?.x ?? 0) + (board?.w ?? 0))
		expect(a.pose).toBe("write")

		// still planning: stays put
		for (let i = 0; i < 400; i++) stepOffice(state, 16)
		expect(a.phase).toBe("trip")

		// the work moves on: it goes back, but not before its minimum stay is up
		syncActors(
			state,
			[input("a", "thinking", { activity: activity("thinking", { since: NOW + 1 }) }), input("b")],
			NOW,
		)
		settle(state)
		expect(a.phase).toBe("home")
		expect([a.x, a.y]).toEqual([home.x, home.y])
	})

	test("an agent idle for 45 s fetches coffee; a plain shell does not", () => {
		const layout = room(88, 44, 2)
		const state = createOffice(layout)
		const idleFor = (ms: number, agent: string | undefined) =>
			activity("idle", { since: NOW - ms, agent })
		syncActors(
			state,
			[
				input("tired", "idle", { activity: idleFor(50_000, "claude") }),
				input("fresh", "idle", { activity: idleFor(10_000, "claude") }),
				input("shell", "idle", { activity: idleFor(50_000, undefined) }),
			],
			NOW,
		)
		settle(state)
		stepOffice(state, 16)
		expect(actor(state, "tired").phase).toBe("trip")
		expect(actor(state, "tired").tripStation).toBe("coffee")
		expect(actor(state, "fresh").phase).toBe("home")
		expect(actor(state, "shell").phase).toBe("home")

		const coffee = layout.stations.find((s) => s.station.id === "coffee")
		const tired = actor(state, "tired")
		for (let i = 0; i < 1000 && (tired.x !== tired.tx || tired.y !== tired.ty); i++) {
			stepOffice(state, 16)
		}
		// the coffee tile is in the left column, so the agent stands beside it, feet on its base line
		expect([tired.x, tired.y]).toEqual([(coffee?.rect.x ?? 0) + 8, (coffee?.rect.y ?? 0) - 2])
		expect(tired.pose).toBe("sip")
		// idle forever: it stays at the machine
		for (let i = 0; i < 600; i++) stepOffice(state, 16)
		expect(tired.phase).toBe("trip")
	})

	test("a visit to a station that sends no prompt is short, then the agent walks back", () => {
		const layout = room(88, 44, 1)
		const state = createOffice(layout)
		syncActors(state, [input("a", "thinking")], NOW)
		settle(state)
		const a = actor(state, "a")
		const home = { x: a.x, y: a.y }
		sendToStation(state, "a", "megaphone", NOW)
		expect(a.phase).toBe("trip")
		expect(a.tripStation).toBe("megaphone")
		const tile = layout.stations.find((s) => s.station.id === "megaphone")?.rect
		for (let i = 0; i < 2000 && (a.x !== a.tx || a.y !== a.ty); i++) stepOffice(state, 16)
		expect([a.x, a.y]).toEqual([(tile?.x ?? 0) + 8, (tile?.y ?? 0) - 2])
		const arrived = state.time
		settle(state)
		expect(state.time - arrived).toBeGreaterThanOrEqual(1500)
		expect([a.x, a.y]).toEqual([home.x, home.y])
	})

	test("leave walks an agent up the aisle and out of the door; with no door it is gone at once", () => {
		const layout = room(88, 44, 2)
		const state = createOffice(layout)
		syncActors(state, [input("a"), input("b")], NOW)
		settle(state)
		state.selected = "a"
		leave(state, "a")
		expect(actor(state, "a").phase).toBe("leaving")
		for (let i = 0; i < 1000; i++) stepOffice(state, 16)
		expect(state.actors.map((x) => x.id)).toEqual(["b"])
		expect(state.selected).toBe("")

		const noDoor = createOffice(
			room(
				88,
				44,
				1,
				DEFAULT_STATIONS.filter((s) => s.id !== "door"),
			),
		)
		syncActors(noDoor, [input("a")], NOW)
		leave(noDoor, "a")
		expect(noDoor.actors).toHaveLength(0)
	})

	test("an envelope flies between two desks for 700 ms", () => {
		const state = createOffice(room(88, 44, 2))
		syncActors(state, [input("a"), input("b")], NOW)
		settle(state)
		sendEnvelope(state, "a", "b")
		sendEnvelope(state, "a", "nobody")
		sendEnvelope(state, "a", "a")
		expect(state.envelopes).toHaveLength(1)
		expect(stepOffice(state, 350)).toBe(true)
		expect(state.envelopes[0]?.t).toBeCloseTo(0.5, 5)
		expect(stepOffice(state, 400)).toBe(true)
		expect(state.envelopes).toHaveLength(0)
	})

	test("things that animate on the clock report a change when their frame turns over", () => {
		const state = createOffice(room(88, 44, 1))
		syncActors(state, [input("a", "thinking")], NOW)
		settle(state)
		// the thinking dots hop every 300 ms
		const dirty: boolean[] = []
		for (let i = 0; i < 40; i++) dirty.push(stepOffice(state, 16))
		expect(dirty.some(Boolean)).toBe(true)
		expect(dirty.some((d) => !d)).toBe(true)
	})
})

/** Step the office `ms` in 16 ms frames. */
function run(state: OfficeState, ms: number, dt = 16): void {
	for (let t = 0; t < ms; t += dt) stepOffice(state, dt)
}

describe("stationFor", () => {
	const layout = room(88, 44, 1)
	const agent = (kind: ActivityKind, detail = "") => ({ agent: "claude", kind, detail })

	test("planning goes to the board and an agent that needs you goes to the phone", () => {
		expect(stationFor(agent("planning", "updating tasks"), layout, 0)).toBe("board")
		expect(stationFor(agent("waiting", "needs your answer"), layout, 0)).toBe("megaphone")
	})

	test("test, commit and review commands go to tests, save and review", () => {
		for (const d of [
			"bun test",
			"Run tests",
			"cargo test -p x",
			"go test ./...",
			"npm test",
			"vitest",
		]) {
			expect(stationFor(agent("running", d), layout, 0)).toBe("tests")
		}
		for (const d of ["git commit -m x", "git push origin main", "Commit the changes"]) {
			expect(stationFor(agent("running", d), layout, 0)).toBe("ship")
		}
		for (const d of ["Review the diff", "git diff --stat"]) {
			expect(stationFor(agent("running", d), layout, 0)).toBe("review")
		}
		expect(stationFor(agent("delegating", "review the plan"), layout, 0)).toBe("review")
		expect(stationFor(agent("running", "ls -la"), layout, 0)).toBeNull()
	})

	test("a file name that happens to say test is just editing", () => {
		expect(stationFor(agent("editing", "scene.test.ts"), layout, 0)).toBeNull()
		expect(stationFor(agent("reading", "commit.md"), layout, 0)).toBeNull()
	})

	test("only an agent idle for 45 s fetches coffee", () => {
		expect(stationFor(agent("idle"), layout, 44_999)).toBeNull()
		expect(stationFor(agent("idle"), layout, 45_000)).toBe("coffee")
		expect(stationFor(agent("thinking"), layout, 90_000)).toBeNull()
	})

	test("plain shells have no station", () => {
		for (const kind of ["planning", "waiting", "running", "idle"] as const) {
			const shell = { agent: undefined, kind, detail: "bun test" }
			expect(stationFor(shell, layout, 90_000)).toBeNull()
		}
	})

	test("a station that is not in the room is never chosen", () => {
		const bare = room(
			88,
			44,
			1,
			DEFAULT_STATIONS.filter((s) => !["board", "megaphone", "tests", "coffee"].includes(s.id)),
		)
		expect(stationFor(agent("planning"), bare, 0)).toBeNull()
		expect(stationFor(agent("waiting"), bare, 0)).toBeNull()
		expect(stationFor(agent("running", "bun test"), bare, 0)).toBeNull()
		expect(stationFor(agent("idle"), bare, 99_000)).toBeNull()
		expect(stationFor(agent("running", "git commit"), bare, 0)).toBe("ship")
	})
})

describe("station presence", () => {
	const tile = (layout: OfficeLayout, id: string) =>
		layout.stations.find((s) => s.station.id === id)?.rect ?? { x: 0, y: 0, w: 0, h: 0 }

	test("an agent running the tests stands at the tests tile until the work changes", () => {
		const layout = room(88, 44, 1)
		const state = createOffice(layout)
		syncActors(
			state,
			[input("a", "running", { activity: activity("running", { detail: "bun test" }) })],
			NOW,
		)
		const a = actor(state, "a")
		// walk in, set up the desk, then walk over
		run(state, 8000)
		expect(a.phase).toBe("trip")
		expect(a.tripStation).toBe("tests")
		expect([a.x, a.y]).toEqual([tile(layout, "tests").x - 8, tile(layout, "tests").y - 2])

		// back to thinking: it walks home
		syncActors(
			state,
			[input("a", "thinking", { activity: activity("thinking", { since: NOW + 6000 }) })],
			NOW + 6000,
		)
		run(state, 6000)
		expect(a.phase).toBe("home")
	})

	test("a switch from one activity station to another does not go via the desk", () => {
		const layout = room(88, 44, 1)
		const state = createOffice(layout)
		const doing = (detail: string, since: number) => [
			input("a", "running", { activity: activity("running", { detail, since }) }),
		]
		syncActors(state, doing("bun test", NOW), NOW)
		const a = actor(state, "a")
		run(state, 6000)
		expect(a.tripStation).toBe("tests")
		syncActors(state, doing("git commit -m x", NOW + 6000), NOW + 6000)
		const phases = new Set<string>()
		for (let i = 0; i < 600; i++) {
			stepOffice(state, 16)
			phases.add(a.phase)
		}
		expect(phases.has("returning")).toBe(false)
		expect(a.phase).toBe("trip")
		expect(a.tripStation).toBe("ship")
		expect([a.x, a.y]).toEqual([tile(layout, "ship").x - 8, tile(layout, "ship").y - 2])
	})

	test("activity trips keep their minimum stay even when the work changes at once", () => {
		const layout = room(88, 44, 1)
		const state = createOffice(layout)
		const doing = (kind: ActivityKind, detail: string, since: number) => [
			input("a", kind, { activity: activity(kind, { detail, since }) }),
		]
		syncActors(state, doing("running", "bun test", NOW), NOW)
		const a = actor(state, "a")
		for (let i = 0; i < 1000 && a.phase !== "trip"; i++) stepOffice(state, 16)
		expect(a.tripStation).toBe("tests")
		const started = state.time
		syncActors(state, doing("thinking", "", NOW + 1), NOW + 1)
		// still walking there: it does not turn around before the minimum stay is up
		run(state, 400)
		expect(a.phase).toBe("trip")
		for (let i = 0; i < 1000 && a.phase === "trip"; i++) stepOffice(state, 16)
		expect(state.time - started).toBeGreaterThanOrEqual(2500)
	})

	test("an agent that needs you walks to the phone and goes home when it stops waiting", () => {
		const layout = room(88, 44, 1)
		const state = createOffice(layout)
		syncActors(state, [input("a", "waiting")], NOW)
		const a = actor(state, "a")
		run(state, 6000)
		expect(a.phase).toBe("trip")
		expect(a.tripStation).toBe("megaphone")
		expect([a.x, a.y]).toEqual([tile(layout, "megaphone").x + 8, tile(layout, "megaphone").y - 2])
		expect(a.pose).toBe(STATION_ART.megaphone.pose)
		// still waiting, however long
		run(state, 20_000)
		expect(a.tripStation).toBe("megaphone")

		syncActors(
			state,
			[input("a", "thinking", { activity: activity("thinking", { since: state.time }) })],
			state.time,
		)
		run(state, 6000)
		expect(a.phase).toBe("home")
	})

	test("a prompted visit lasts while the agent works and ends when it is quiet again", () => {
		const layout = room(88, 44, 1)
		const state = createOffice(layout)
		syncActors(state, [input("a", "idle", { activity: activity("idle", { since: NOW }) })], NOW)
		settle(state)
		const a = actor(state, "a")
		sendToStation(state, "a", "tests", NOW)
		expect(a.phase).toBe("trip")
		run(state, 4000)
		// arrived, 1.5 s are long over, but nothing has happened yet: it waits for the prompt to start
		expect(a.phase).toBe("trip")
		expect(a.tripStation).toBe("tests")

		const now = (kind: ActivityKind) => [
			input("a", kind, { activity: activity(kind, { since: NOW + state.time }) }),
		]
		syncActors(state, now("thinking"), NOW + state.time)
		run(state, 20_000)
		expect(a.phase).toBe("trip")
		syncActors(state, now("running"), NOW + state.time)
		run(state, 20_000)
		expect(a.phase).toBe("trip")

		syncActors(state, now("idle"), NOW + state.time)
		run(state, 200)
		expect(a.phase).toBe("returning")
		run(state, 6000)
		expect(a.phase).toBe("home")
	})

	test("a prompted visit that never shows any activity ends after 8 s", () => {
		const layout = room(88, 44, 1)
		const state = createOffice(layout)
		syncActors(state, [input("a", "idle", { activity: activity("idle", { since: NOW }) })], NOW)
		settle(state)
		const a = actor(state, "a")
		sendToStation(state, "a", "review", NOW)
		run(state, 7000)
		expect(a.phase).toBe("trip")
		run(state, 6000)
		expect(["returning", "home"]).toContain(a.phase)
	})

	test("a prompted visit is capped at ten minutes", () => {
		const layout = room(88, 44, 1)
		const state = createOffice(layout)
		syncActors(state, [input("a", "thinking")], NOW)
		settle(state)
		const a = actor(state, "a")
		sendToStation(state, "a", "ship", NOW)
		run(state, 9 * 60_000, 1000)
		expect(a.phase).toBe("trip")
		run(state, 90_000, 1000)
		expect(["returning", "home"]).toContain(a.phase)
	})

	test("when a prompted visit ends the agent's activity takes over", () => {
		const layout = room(88, 44, 1)
		const state = createOffice(layout)
		syncActors(state, [input("a", "idle")], NOW)
		settle(state)
		const a = actor(state, "a")
		sendToStation(state, "a", "tests", NOW)
		run(state, 2000)
		// it ran the tests; now it is waiting on you
		syncActors(
			state,
			[input("a", "running", { activity: activity("running", { since: NOW + 2000 }) })],
			NOW + 2000,
		)
		run(state, 100)
		syncActors(
			state,
			[input("a", "waiting", { activity: activity("waiting", { since: NOW + 2100 }) })],
			NOW + 2100,
		)
		run(state, 6000)
		expect(a.phase).toBe("trip")
		expect(a.tripStation).toBe("megaphone")
	})

	test("two agents sent to the same tile stand apart and queue into the room", () => {
		const layout = room(88, 44, 2)
		const state = createOffice(layout)
		syncActors(state, [input("a", "idle"), input("b", "idle")], NOW)
		settle(state)
		sendToStation(state, "a", "tests", NOW)
		stepOffice(state, 16)
		sendToStation(state, "b", "tests", NOW)
		run(state, 6000)
		const a = actor(state, "a")
		const b = actor(state, "b")
		const t = tile(layout, "tests")
		// the tests tile is in the right column: the queue grows to the left
		expect([a.x, a.y]).toEqual([t.x - 8, t.y - 2])
		expect(b.x).toBeLessThan(a.x)
		expect([a.x, a.y]).not.toEqual([b.x, b.y])
		expect(b.y % 2).toBe(0)
		expect(Math.abs(b.y - a.y)).toBeLessThanOrEqual(4)

		// the first one goes home: the second steps up to the front
		returnHome(state, a)
		run(state, 2000)
		expect([b.x, b.y]).toEqual([t.x - 8, t.y - 2])
	})

	test("left-column and wall stations queue too, and the door spreads along the wall", () => {
		const layout = room(88, 44, 3)
		const state = createOffice(layout)
		syncActors(state, [input("a", "idle"), input("b", "idle"), input("c", "idle")], NOW)
		settle(state)
		for (const id of ["coffee", "docs", "door"]) {
			for (const who of ["a", "b", "c"]) sendToStation(state, who, id, NOW)
			run(state, 400)
			const spots = state.actors.map((x) => `${x.tx},${x.ty}`)
			expect(new Set(spots).size).toBe(3)
			for (const x of state.actors) {
				expect(x.tripStation).toBe(id)
				expect(x.ty % 2).toBe(0)
				expect(x.tx).toBeGreaterThanOrEqual(0)
				expect(x.tx + 8).toBeLessThanOrEqual(layout.w)
			}
			const left = tile(layout, "coffee")
			if (id === "coffee") {
				const xs = state.actors.map((x) => x.tx).sort((p, q) => p - q)
				expect(xs[0]).toBe(left.x + 8)
				expect(xs[2]).toBeGreaterThan(xs[1] ?? 0)
			}
			for (const who of state.actors) returnHome(state, who)
			settle(state)
		}
	})

	test("three agents at the board write at three different spots on it", () => {
		const layout = room(88, 44, 3)
		const state = createOffice(layout)
		const planning = (since: number) =>
			["a", "b", "c"].map((id) =>
				input(id, "planning", { activity: activity("planning", { since }) }),
			)
		syncActors(state, planning(NOW), NOW)
		run(state, 8000)
		const board = layout.board
		const xs = state.actors.map((x) => x.x)
		for (const x of state.actors) {
			expect(x.phase).toBe("trip")
			expect(x.tripStation).toBe("board")
			expect(x.y).toBe(10)
			expect(x.x).toBeGreaterThanOrEqual((board?.x ?? 0) + 2)
			expect(x.x + 8).toBeLessThanOrEqual((board?.x ?? 0) + (board?.w ?? 0))
		}
		expect(new Set(xs).size).toBe(3)
		// even a small board keeps four visitors apart
		const small = room(44, 70, 4)
		const crowd = createOffice(small)
		syncActors(
			crowd,
			["a", "b", "c", "d"].map((id) => input(id, "planning")),
			NOW,
		)
		run(crowd, 8000)
		expect(new Set(crowd.actors.map((x) => x.x)).size).toBe(4)
	})
})

describe("using a station", () => {
	const tile = (layout: OfficeLayout, id: string) =>
		layout.stations.find((s) => s.station.id === id)?.rect ?? { x: 0, y: 0, w: 0, h: 0 }

	/** Walk `a` to the spot it was sent to (up to 50 s). */
	function arrive(state: OfficeState, id: string): void {
		const a = actor(state, id)
		for (let i = 0; i < 3000 && (a.x !== a.tx || a.y !== a.ty); i++) stepOffice(state, 16)
	}

	test("at a tile an agent does what the tile is for: its pose comes from the tile's art", () => {
		// a room with a slot for every station of the library
		const layout = room(200, 80, 1, STATION_LIBRARY)
		const state = createOffice(layout)
		syncActors(state, [input("a", "thinking")], NOW)
		settle(state)
		const a = actor(state, "a")
		expect(layout.stations).toHaveLength(STATION_LIBRARY.length)
		for (const slot of layout.stations) {
			sendToStation(state, "a", slot.station.id, NOW)
			arrive(state, "a")
			expect([a.x, a.y]).toEqual([a.tx, a.ty])
			// the board is written on and the door only waited at; every tile has its own use
			const pose =
				slot.station.id === "board"
					? "write"
					: slot.station.id === "door"
						? "idle"
						: STATION_ART[slot.station.icon].pose
			expect([slot.station.id, a.pose]).toEqual([slot.station.id, pose])
			returnHome(state, a)
			settle(state)
		}
	})

	test("an agent at the mug sips, and the tiles do not all call for the same pose", () => {
		expect(STATION_ART.coffee.pose).toBe("sip")
		const tiles = STATION_LIBRARY.filter((s) => s.id !== "board" && s.id !== "door")
		expect(new Set(tiles.map((s) => STATION_ART[s.icon].pose)).size).toBeGreaterThanOrEqual(4)

		const layout = room(88, 44, 1)
		const state = createOffice(layout)
		syncActors(state, [input("a", "thinking")], NOW)
		settle(state)
		sendToStation(state, "a", "coffee", NOW)
		arrive(state, "a")
		expect(actor(state, "a").pose).toBe("sip")
	})

	test("every pose an agent takes at a tile animates while it stays", () => {
		const layout = room(200, 80, 1, STATION_LIBRARY)
		const state = createOffice(layout)
		syncActors(state, [input("a", "thinking")], NOW)
		settle(state)
		const a = actor(state, "a")
		for (const slot of layout.stations) {
			if (slot.rect === layout.board || slot.rect === layout.door) continue
			sendToStation(state, "a", slot.station.id, NOW)
			arrive(state, "a")
			let flips = 0
			let frame = a.frame
			for (let i = 0; i < 75; i++) {
				stepOffice(state, 16)
				if (a.frame !== frame) flips++
				frame = a.frame
			}
			// 1.2 s at the slowest pose (800 ms) shows at least one new frame
			expect([slot.station.id, flips > 0]).toEqual([slot.station.id, true])
			returnHome(state, a)
			settle(state)
		}
	})

	test("an agent at a side tile faces it; at a wall tile those off to the side face it too", () => {
		const layout = room(88, 44, 3)
		const state = createOffice(layout)
		syncActors(state, [input("a", "thinking"), input("b", "thinking"), input("c", "thinking")], NOW)
		settle(state)
		const a = actor(state, "a")
		sendToStation(state, "a", "coffee", NOW)
		arrive(state, "a")
		// coffee is in the left column: the agent stands to its right and looks left
		expect(a.facing).toBe(-1)
		returnHome(state, a)
		settle(state)
		sendToStation(state, "a", "tests", NOW)
		arrive(state, "a")
		expect(a.facing).toBe(1)
		returnHome(state, a)
		settle(state)

		// three at the docs on the wall: one right under it, one to either side, both looking at it
		const docs = tile(layout, "docs")
		for (const id of ["a", "b", "c"]) {
			sendToStation(state, id, "docs", NOW)
			stepOffice(state, 16)
		}
		for (const id of ["a", "b", "c"]) arrive(state, id)
		const [first, second, third] = ["a", "b", "c"].map((id) => actor(state, id))
		expect([first?.x, first?.y]).toEqual([docs.x, 12])
		expect([second?.x, second?.y]).toEqual([docs.x + 9, 12])
		expect([third?.x, third?.y]).toEqual([docs.x - 9, 12])
		expect(second?.facing).toBe(-1)
		expect(third?.facing).toBe(1)
	})

	test("a station in use redraws on its own 300 ms beat even while the agent holds still", () => {
		const layout = room(88, 44, 1)
		const state = createOffice(layout)
		// idle for 46 s: it fetches coffee and stays there, with nothing else on the clock to move
		syncActors(
			state,
			[input("a", "idle", { activity: activity("idle", { since: NOW - 46_000 }) })],
			NOW,
		)
		const a = actor(state, "a")
		for (let i = 0; i < 3000 && !(a.phase === "trip" && a.x === a.tx && a.y === a.ty); i++) {
			stepOffice(state, 16)
		}
		expect(a.tripStation).toBe("coffee")
		let beats = 0
		let flips = 0
		for (let i = 0; i < 125; i++) {
			const before = state.time
			const frame = a.frame
			const dirty = stepOffice(state, 16)
			const beat = Math.floor(before / STATION_ANIM_MS) !== Math.floor(state.time / STATION_ANIM_MS)
			const flipped = a.frame !== frame
			// a redraw is due exactly when the station turns to its other frame or the pose does
			expect(dirty).toBe(beat || flipped)
			if (beat) beats++
			if (flipped) flips++
		}
		expect(beats).toBeGreaterThanOrEqual(6)
		// the mug's own frames turn over slower than the station's beat: the beat did the redrawing
		expect(flips).toBeLessThan(beats)
	})

	test("the board and the door do not beat: nothing redraws while an agent waits there", () => {
		const layout = room(88, 44, 1)
		const state = createOffice(layout)
		syncActors(state, [input("a", "reading")], NOW)
		settle(state)
		const a = actor(state, "a")
		sendToStation(state, "a", "door", NOW)
		arrive(state, "a")
		// at the door the pose is idle (600 ms frames); everything else holds still
		for (let i = 0; i < 40; i++) {
			const before = state.time
			const frame = a.frame
			const dirty = stepOffice(state, 16)
			const flipped = a.frame !== frame
			const beat = Math.floor(before / STATION_ANIM_MS) !== Math.floor(state.time / STATION_ANIM_MS)
			if (beat && !flipped) expect(dirty).toBe(false)
		}
	})

	test("switching stations keeps a visit to one that is still there, wherever it moved to", () => {
		const without = (id: string) =>
			room(
				120,
				44,
				1,
				DEFAULT_STATIONS.filter((s) => s.id !== id),
			)
		const full = room(120, 44, 1)
		const state = createOffice(full)
		syncActors(state, [input("a", "thinking")], NOW)
		settle(state)
		sendToStation(state, "a", "tests", NOW)
		const a = actor(state, "a")
		arrive(state, "a")
		const before = tile(full, "tests")
		// tests is the second tile: the right column's first slot
		expect([a.x, a.y]).toEqual([before.x - 8, before.y - 2])

		// coffee is switched off: tests moves up to the first slot, in the left column
		const noCoffee = without("coffee")
		relayout(state, noCoffee)
		expect(a.phase).toBe("trip")
		expect(a.tripStation).toBe("tests")
		// the first step re-aims it at the tile's new spot
		run(state, 6000)
		const after = tile(noCoffee, "tests")
		expect(after).not.toEqual(before)
		expect([a.x, a.y]).toEqual([after.x + 8, after.y - 2])
		expect(a.pose).toBe(STATION_ART.tests.pose)

		// tests itself is switched off: there is nothing to visit, so the agent goes home
		relayout(state, without("tests"))
		settle(state)
		expect(a.phase).toBe("home")
		expect(state.drag).toBeNull()
	})
})

describe("bubbleFor", () => {
	test("shows the activity, nothing for shells and fresh idleness, a z after 60 s", () => {
		const state = createOffice(room(88, 44, 1))
		syncActors(state, [input("a", "editing")], NOW)
		const a = actor(state, "a")
		expect(bubbleFor(a, 0)).toBe("editing")
		for (const kind of ["shell", "spawning", "idle"] as const) {
			a.kind = kind
			a.since = 0
			expect(bubbleFor(a, 1000)).toBeNull()
		}
		expect(bubbleFor(a, SLEEP_AFTER_MS)).toBe("sleeping")
		a.kind = "waiting"
		expect(bubbleFor(a, 0)).toBe("waiting")
		a.phase = "dragged"
		expect(bubbleFor(a, 0)).toBeNull()
	})
})

describe("hit testing", () => {
	function stage(): { state: OfficeState; layout: OfficeLayout } {
		const layout = room(88, 44, 2)
		const state = createOffice(layout)
		syncActors(state, [input("a"), input("b")], NOW)
		settle(state)
		return { state, layout }
	}

	test("actorAt covers the 8 × 10 box and prefers the one nearer the viewer", () => {
		const { state } = stage()
		const a = actor(state, "a")
		const b = actor(state, "b")
		expect(actorAt(state, a.x, a.y)?.id).toBe("a")
		expect(actorAt(state, a.x + 7, a.y + 9)?.id).toBe("a")
		expect(actorAt(state, a.x + 8, a.y)).toBeUndefined()
		expect(actorAt(state, a.x, a.y + 10)).toBeUndefined()

		// stand b on top of a, one row lower: the lower one is drawn last
		b.x = a.x + 2
		b.y = a.y + 4
		expect(actorAt(state, a.x + 3, a.y + 5)?.id).toBe("b")
		expect(actorAt(state, a.x + 3, a.y + 1)?.id).toBe("a")

		// walking out of the door: no longer grabbable
		b.phase = "leaving"
		expect(actorAt(state, a.x + 3, a.y + 5)?.id).toBe("a")
	})

	test("stationAt grows each station by one pixel and includes the board and the door", () => {
		const { state, layout } = stage()
		const tests = layout.stations.find((s) => s.station.id === "tests")?.rect
		expect(tests).toBeDefined()
		const r = tests ?? { x: 0, y: 0, w: 0, h: 0 }
		expect(stationAt(state, r.x, r.y)?.station.id).toBe("tests")
		expect(stationAt(state, r.x - 1, r.y - 1)?.station.id).toBe("tests")
		expect(stationAt(state, r.x + r.w, r.y + r.h)?.station.id).toBe("tests")
		expect(stationAt(state, r.x - 2, r.y)).toBeUndefined()
		expect(stationAt(state, layout.board?.x ?? 0, 4)?.station.id).toBe("board")
		expect(stationAt(state, (layout.door?.x ?? 0) + 2, 4)?.station.id).toBe("door")
		expect(stationAt(state, 40, 30)).toBeUndefined()
	})

	test("a tile also answers for the row of its label, and a column of tiles leaves no gap", () => {
		const { state, layout } = stage()
		const at = (id: string) => layout.stations.find((s) => s.station.id === id)?.rect
		const coffee = at("coffee")
		const megaphone = at("megaphone")
		expect(coffee).toEqual({ x: 1, y: 14, w: 8, h: 8 })
		expect(megaphone).toEqual({ x: 1, y: 24, w: 8, h: 8 })
		// down the column: the tile, its label row (both pixel rows of the cell), then the next tile
		for (let py = 13; py < 34; py++) {
			expect([py, stationAt(state, 4, py)?.station.id]).toEqual([
				py,
				py < 24 ? "coffee" : "megaphone",
			])
		}
		// the board and the door have no label row: they only grow by a pixel
		const board = layout.board ?? { x: 0, y: 0, w: 0, h: 0 }
		expect(stationAt(state, board.x, board.y + board.h)?.station.id).toBe("board")
		expect(stationAt(state, board.x, board.y + board.h + 1)).toBeUndefined()
		// a wall tile's label row is on the wall, just under it
		const docs = at("docs") ?? { x: 0, y: 0, w: 0, h: 0 }
		expect(stationAt(state, docs.x + 3, docs.y + docs.h + 1)?.station.id).toBe("docs")
		expect(stationAt(state, docs.x + 3, docs.y + docs.h + 2)).toBeUndefined()
	})

	test("cellAt finds the desk under a point, or -1", () => {
		const { state, layout } = stage()
		const second = layout.cells[1]
		expect(second).toBeDefined()
		const c = second ?? { x: 0, y: 0, w: 0, h: 0 }
		expect(cellAt(state, c.x, c.y)).toBe(1)
		expect(cellAt(state, c.x + c.w - 1, c.y + c.h - 1)).toBe(1)
		expect(cellAt(state, c.x + c.w, c.y)).not.toBe(1)
		expect(cellAt(state, 0, 0)).toBe(-1)
	})
})

describe("relayout", () => {
	test("seated agents snap to their desks in the new room", () => {
		const state = createOffice(room(64, 44, 2))
		syncActors(state, [input("a"), input("b")], NOW)
		settle(state)
		const bigger = room(120, 60, 2)
		relayout(state, bigger)
		for (const a of state.actors) {
			const cell = bigger.cells[a.cell]
			expect(a.phase).toBe("home")
			expect([a.x, a.y]).toEqual([(cell?.x ?? 0) + 1, cell?.y ?? 0])
		}
	})

	test("a shrinking room pushes the agents that no longer fit into the overflow", () => {
		const state = createOffice(room(120, 60, 8))
		syncActors(
			state,
			Array.from({ length: 8 }, (_, i) => input(`p${i}`)),
			NOW,
		)
		settle(state)
		const small = room(44, 26, 8)
		expect(small.capacity).toBeLessThan(8)
		relayout(state, small)
		expect(state.actors.length + state.overflow).toBe(8)
		expect(state.actors).toHaveLength(Math.max(0, small.capacity - 1))
		expect(new Set(state.actors.map((a) => a.cell)).size).toBe(state.actors.length)
	})
})

describe("random sessions", () => {
	/** Every rule the rest of the app leans on, checked after each operation. */
	function expectSound(state: OfficeState): void {
		const { layout } = state
		const ids = state.actors.map((a) => a.id)
		expect(new Set(ids).size).toBe(ids.length)
		const seated = state.actors.filter((a) => a.phase !== "leaving")
		const cells = seated.map((a) => a.cell)
		expect(new Set(cells).size).toBe(cells.length)
		for (const c of cells) {
			expect(c).toBeGreaterThanOrEqual(0)
			expect(c).toBeLessThan(layout.capacity)
		}
		for (const a of state.actors) {
			for (const v of [a.x, a.y, a.tx, a.ty, a.since, a.tripUntil])
				expect(Number.isFinite(v)).toBe(true)
			if (a.phase === "dragged") {
				expect(state.drag?.actor).toBe(a.id)
				continue
			}
			expect(a.x).toBeGreaterThanOrEqual(0)
			expect(a.y).toBeGreaterThanOrEqual(0)
			expect(a.x + 8).toBeLessThanOrEqual(layout.w)
			expect(a.y + 10).toBeLessThanOrEqual(layout.h)
			if (a.phase === "home") expect([a.x, a.y]).toEqual([a.tx, a.ty])
		}
		// nothing the pointer or the selection refers to may be gone
		for (const id of [state.selected, state.hovered, state.press?.actor, state.drag?.actor]) {
			if (id) expect(ids).toContain(id)
		}
	}

	test("a long run of syncs, resizes, walks, drags and departures never breaks the scene", () => {
		let seed = 20241126
		const rnd = () => {
			seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
			return seed / 4294967296
		}
		const int = (n: number) => Math.floor(rnd() * n)
		const kinds: ActivityKind[] = [
			"spawning",
			"shell",
			"idle",
			"thinking",
			"editing",
			"running",
			"reading",
			"planning",
			"messaging",
			"waiting",
		]
		const theme = defaultOfficeTheme()

		for (let round = 0; round < 40; round++) {
			const stations = STATION_LIBRARY.filter(() => rnd() > 0.15)
			let w = 44 + int(100)
			let h = 26 + int(50)
			let count = int(12)
			const first = layoutOffice(w, h, stations, count)
			if (!first) continue
			const state = createOffice(first)
			let now = NOW
			const inputs = (): ActorInput[] =>
				Array.from({ length: count }, (_, i) => ({
					id: `p${i}`,
					color: rnd() < 0.8 ? "#aabbcc" : undefined,
					activity: activity(kinds[int(kinds.length)] ?? "idle", {
						agent: rnd() < 0.8 ? "claude" : undefined,
						since: now - int(120_000),
						helpers: int(4),
						todos: rnd() < 0.3 ? [{ id: "1", text: "t", state: "active" }] : [],
					}),
				}))

			for (let step = 0; step < 120; step++) {
				const some = state.actors.length > 0 ? state.actors[int(state.actors.length)] : undefined
				switch (int(9)) {
					case 0:
						count = Math.max(0, count + int(5) - 2)
						syncActors(state, inputs(), now)
						break
					case 1: {
						w = Math.max(44, w + int(40) - 20)
						h = Math.max(26, h + int(24) - 12)
						const next = layoutOffice(w, h, stations, count)
						if (next) relayout(state, next)
						break
					}
					case 2:
					case 3:
					case 4:
						for (let i = 0; i < 1 + int(20); i++) {
							const dt = [0, 1, 16, 33, 100, 500, 2000][int(7)] ?? 16
							stepOffice(state, dt)
							now += dt
						}
						break
					case 5: {
						const x = some ? Math.round(some.x) + int(8) : int(w)
						const y = some ? Math.round(some.y) + int(10) : int(h)
						pointer(
							state,
							{ type: "down", px: x, py: y, inside: true, time: now },
							DEFAULT_PAIR_PROMPT,
						)
						for (let i = 0; i < int(4); i++) {
							const at = {
								px: int(w + 20) - 10,
								py: int(h + 20) - 10,
								inside: rnd() < 0.8,
								time: now,
							}
							pointer(state, { type: "drag", ...at }, DEFAULT_PAIR_PROMPT)
							describeDrop(state, rnd() < 0.5 ? DEFAULT_PAIR_PROMPT : null)
						}
						break
					}
					case 6:
						pointer(
							state,
							{
								type: (["up", "move", "out", "up"] as const)[int(4)] ?? "up",
								px: int(w),
								py: int(h),
								inside: rnd() < 0.8,
								time: now,
							},
							rnd() < 0.5 ? DEFAULT_PAIR_PROMPT : null,
						)
						break
					case 7:
						if (some) leave(state, some.id)
						break
					default:
						if (some) {
							const slot = state.layout.stations[int(state.layout.stations.length)]
							if (slot) sendToStation(state, some.id, slot.station.id)
							const other = state.actors[int(state.actors.length)]
							if (other) sendEnvelope(state, some.id, other.id)
						}
				}
				expectSound(state)
				const canvas = createCanvas(state.layout.w, state.layout.h, 0)
				drawOffice(state, canvas, theme)
				officeLabels(state, theme)
			}
		}
	})
})
