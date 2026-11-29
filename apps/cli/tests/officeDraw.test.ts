import { describe, expect, test } from "bun:test"
import type { ActivityKind, AgentActivity } from "../src/app/activity"
import { defaultOfficeTheme, drawOffice, officeLabels } from "../src/cli/office/draw"
import { pointer } from "../src/cli/office/pointer"
import {
	type ActorInput,
	BOARD_PAGE_MS,
	createOffice,
	layoutOffice,
	leave,
	type OfficeState,
	sendToStation,
	stepOffice,
	syncActors,
	WALL_H,
} from "../src/cli/office/scene"
import {
	artPalette,
	bubbleRows,
	characterPalette,
	characterRows,
	STATION_ART,
	STATION_SIZE,
} from "../src/cli/office/sprites"
import { DEFAULT_STATIONS, ICON_NAMES } from "../src/cli/office/stations"
import { createCanvas, type PixelCanvas } from "../src/cli/pixels"

const NOW = 1_000_000
const theme = defaultOfficeTheme()
const POSES = [
	"idle",
	"type",
	"walk",
	"raise",
	"write",
	"sip",
	"dangle",
	"phone",
	"read",
	"sweep",
] as const
const KINDS = [
	"thinking",
	"editing",
	"running",
	"reading",
	"searching",
	"browsing",
	"planning",
	"delegating",
	"messaging",
	"waiting",
	"sleeping",
] as const

function activity(kind: ActivityKind, over: Partial<AgentActivity> = {}): AgentActivity {
	return { kind, detail: "", agent: "claude", todos: [], helpers: 0, since: NOW, ...over }
}

function stage(inputs: ActorInput[], w = 88, h = 44): { state: OfficeState; canvas: PixelCanvas } {
	const layout = layoutOffice(w, h, DEFAULT_STATIONS, inputs.length)
	if (!layout) throw new Error("room too small")
	const state = createOffice(layout)
	syncActors(state, inputs, NOW)
	for (let i = 0; i < 2000 && state.actors.some((a) => a.phase !== "home"); i++) {
		stepOffice(state, 16)
	}
	return { state, canvas: createCanvas(w, h, 0xff00ff) }
}

const at = (c: PixelCanvas, x: number, y: number) => c.px[y * c.w + x]

describe("sprites", () => {
	test("every pose has two distinct 8 × 10 frames drawn only with known colours", () => {
		const keys = new Set(Object.keys(characterPalette("x", 0)))
		for (const pose of POSES) {
			const [a, b] = [characterRows(pose, 0), characterRows(pose, 1)]
			expect(a).not.toEqual(b)
			for (const rows of [a, b]) {
				expect(rows).toHaveLength(10)
				for (const row of rows) {
					expect(row).toHaveLength(8)
					for (const ch of row) expect(ch === "." || keys.has(ch)).toBe(true)
				}
			}
		}
	})

	test("a character's look follows its id; its shirt is the pane colour", () => {
		expect(characterPalette("castor", 0x123456)).toEqual(characterPalette("castor", 0x123456))
		expect(characterPalette("castor", 0x123456).c).toBe(0x123456)
		const looks = new Set(
			["castor", "pollux", "optio", "decanus", "aquila", "velites", "hastatus", "triarius"].map(
				(id) => {
					const p = characterPalette(id, 0)
					return `${p.h}-${p.s}`
				},
			),
		)
		expect(looks.size).toBeGreaterThan(2)
	})

	test("every bubble is 7 × 8 in the art palette, and the moving ones move", () => {
		const pal = artPalette(1, 2)
		for (const kind of KINDS) {
			const rows = bubbleRows(kind, 0)
			expect(rows).toHaveLength(8)
			for (const row of rows) {
				expect(row).toHaveLength(7)
				for (const ch of row) expect(ch === "." || ch in pal).toBe(true)
			}
		}
		const dots = [0, 1, 2].map((t) => bubbleRows("thinking", t).join("|"))
		expect(new Set(dots).size).toBe(3)
		expect(bubbleRows("thinking", 3)).toEqual(bubbleRows("thinking", 0))
		// the waiting bubble pulses: accent fill on even ticks, the plain fill on odd ones
		expect(bubbleRows("waiting", 0).join("")).toContain("a")
		expect(bubbleRows("waiting", 1).join("")).not.toContain("a")
	})

	test("every station has 8 × 8 art at rest and two different frames while in use", () => {
		const pal = artPalette(1, 2)
		for (const name of ICON_NAMES) {
			const { idle, active } = STATION_ART[name]
			for (const rows of [idle, ...active]) {
				expect(rows).toHaveLength(STATION_SIZE)
				for (const row of rows) {
					expect(row).toHaveLength(STATION_SIZE)
					for (const ch of row) expect(ch === "." || ch in pal).toBe(true)
				}
			}
			// using a station visibly changes it
			expect(active[0]).not.toEqual(idle)
		}
	})
})

describe("drawOffice", () => {
	test("paints the whole canvas: floor, wall and the furniture on them", () => {
		const { state, canvas } = stage([{ id: "a", activity: activity("thinking") }])
		drawOffice(state, canvas, theme)
		expect(canvas.px.includes(0xff00ff)).toBe(false)
		// wall above, checkered floor below
		expect(at(canvas, 1, 0)).toBe(theme.wall)
		expect(at(canvas, 1, 11)).toBe(theme.skirting)
		expect(new Set([at(canvas, 40, 40), at(canvas, 44, 40)])).toEqual(
			new Set([theme.floorA, theme.floorB]),
		)
	})

	test("each station stands in its slot; the door and the board are drawn where the layout puts them", () => {
		const { state, canvas } = stage([{ id: "a", activity: activity("thinking") }])
		drawOffice(state, canvas, theme)
		const { board, door } = state.layout
		expect(at(canvas, (board?.x ?? 0) + 4, (board?.y ?? 0) + 4)).toBe(0x1f2b26)
		expect(at(canvas, (door?.x ?? 0) + 2, (door?.y ?? 0) + 4)).toBe(0x5b4636)
		const room = new Set([theme.floorA, theme.floorB, theme.wall, theme.skirting])
		for (const slot of state.layout.stations) {
			if (slot.rect === board || slot.rect === door) continue
			const { x, y } = slot.rect
			// the furniture covers part of its slot in more than one material
			const furniture = new Set<number>()
			for (let dy = 0; dy < slot.rect.h; dy++)
				for (let dx = 0; dx < slot.rect.w; dx++) {
					const p = at(canvas, x + dx, y + dy) ?? 0
					if (!room.has(p)) furniture.add(p)
				}
			expect(furniture.size).toBeGreaterThan(2)
		}
	})

	test("a seated agent's monitor lights up in its colour while it works and stays dark when idle", () => {
		const { state, canvas } = stage([
			{ id: "busy", color: "#c6e7f7", activity: activity("thinking") },
			{ id: "idle", color: "#f7c6d9", activity: activity("idle") },
			{ id: "sh", color: "#c6f7ee", activity: activity("shell", { agent: undefined }) },
		])
		drawOffice(state, canvas, theme)
		const screen = (id: string) => {
			const a = state.actors.find((x) => x.id === id)
			const cell = state.layout.cells[a?.cell ?? 0]
			return at(canvas, (cell?.x ?? 0) + 11, (cell?.y ?? 0) + 4)
		}
		expect(screen("busy")).toBe(0xc6e7f7)
		expect(screen("idle")).toBe(0x161616)
		expect(screen("sh")).toBe(0x161616)
	})

	test("editing and running monitors flash between the colour and a lighter one", () => {
		const { state, canvas } = stage([{ id: "a", color: "#808080", activity: activity("editing") }])
		const cell = state.layout.cells[0]
		const seen = new Set<number | undefined>()
		for (let i = 0; i < 12; i++) {
			stepOffice(state, 100)
			drawOffice(state, canvas, theme)
			seen.add(at(canvas, (cell?.x ?? 0) + 11, (cell?.y ?? 0) + 4))
		}
		expect(seen).toEqual(new Set([0x808080, 0xb3b3b3]))
	})

	test("in desk mode only agents that need you get a bubble; the desk label names the rest", () => {
		const { state, canvas } = stage([
			{ id: "a", activity: activity("editing") },
			{ id: "w", activity: activity("waiting") },
			{ id: "sh", activity: activity("shell", { agent: undefined }) },
		])
		drawOffice(state, canvas, theme)
		const corner = (id: string) => {
			const a = state.actors.find((x) => x.id === id)
			return at(canvas, Math.round(a?.x ?? 0) + 5 + 3, Math.round(a?.y ?? 0) - 8)
		}
		// the top edge of the waiting bubble is the accent (even tick)
		expect(corner("w")).toBe(theme.accent)
		expect(corner("a")).not.toBe(0xe8e8e8)
		expect(corner("sh")).not.toBe(0xe8e8e8)
	})

	test("helpers stand next to a desk in the owner's colour", () => {
		const { state, canvas } = stage([
			{ id: "a", color: "#ff0000", activity: activity("thinking", { helpers: 2 }) },
			{ id: "b", color: "#00ff00", activity: activity("thinking", { helpers: 0 }) },
		])
		drawOffice(state, canvas, theme)
		const [ca, cb] = [state.layout.cells[0], state.layout.cells[1]]
		// the helpers' shirts, standing at the desk front
		expect(at(canvas, (ca?.x ?? 0) + 12, (ca?.y ?? 0) + 9)).toBe(0xff0000)
		expect(at(canvas, (ca?.x ?? 0) + 8, (ca?.y ?? 0) + 9)).toBe(0xff0000)
		expect(at(canvas, (cb?.x ?? 0) + 12, (cb?.y ?? 0) + 9)).not.toBe(0x00ff00)
	})

	test("empty cells have no desk; an arriving agent builds its own before sitting down", () => {
		const layout = layoutOffice(88, 44, DEFAULT_STATIONS, 1)
		if (!layout) throw new Error("room too small")
		const state = createOffice(layout)
		syncActors(state, [{ id: "a", activity: activity("thinking") }], NOW)
		const deskTop = (cell: number) => {
			const canvas = createCanvas(88, 44, 0xff00ff)
			drawOffice(state, canvas, theme)
			const r = layout.cells[cell]
			return at(canvas, (r?.x ?? 0) + 14, (r?.y ?? 0) + 8)
		}
		const floor = deskTop(0)
		expect(layout.capacity).toBeGreaterThan(1)
		// walking in: its cell and every other is bare floor
		expect(deskTop(1)).toBe(floor)
		const a = state.actors[0]
		for (let i = 0; i < 2000 && a?.phase !== "building"; i++) stepOffice(state, 16)
		expect(a?.phase).toBe("building")
		expect(a?.pose).toBe("sweep")
		expect(deskTop(0)).toBe(floor)
		for (let i = 0; i < 2000 && a?.phase !== "home"; i++) stepOffice(state, 16)
		expect(a?.phase).toBe("home")
		expect(deskTop(0)).not.toBe(floor)
		expect(deskTop(1)).toBe(floor)
	})

	test("the board lists each agent's current task in chalk, with its todo progress", () => {
		const todos = [
			{ id: "1", text: "write the parser", state: "done" as const },
			{ id: "2", text: "fix the login redirect", state: "active" as const },
			{ id: "3", text: "update the docs", state: "pending" as const },
		]
		const { state } = stage([
			{ id: "castor", color: "#ff0000", activity: activity("thinking", { todos }) },
			{ id: "pollux", activity: activity("thinking"), task: "ship it" },
			{ id: "vega", activity: activity("thinking") },
		])
		const board = state.layout.board
		const labels = officeLabels(state)
		const row = (y: number) => labels.filter((l) => l.y === y && l.x > (board?.x ?? 0))
		const first = row((board?.y ?? 0) + 2).map((l) => l.text)
		expect(first).toHaveLength(3)
		expect(first[0]).toBe("castor")
		expect(first[1]?.startsWith("fix the login")).toBe(true)
		expect(first[2]).toBe(" 1/3")
		expect(row((board?.y ?? 0) + 2)[0]?.color).toBe(0xff0000)
		// a reported task without todos still makes a line; an agent with neither does not
		expect(row((board?.y ?? 0) + 4).map((l) => l.text)).toEqual(["pollux", "ship it"])
		expect(labels.some((l) => l.text === "vega" && l.y < WALL_H)).toBe(false)
	})

	test("an empty board says so; more than four agents page through", () => {
		const quiet = stage([{ id: "a", activity: activity("thinking") }]).state
		expect(officeLabels(quiet).some((l) => l.text === "no tasks yet")).toBe(true)

		const busy = stage(
			Array.from({ length: 6 }, (_, i) => ({
				id: `p${i}`,
				activity: activity("thinking"),
				task: `task ${i}`,
			})),
		).state
		busy.time = 0
		const names = () =>
			officeLabels(busy)
				.filter((l) => l.y < WALL_H && l.text.startsWith("p"))
				.map((l) => l.text)
		expect(names()).toEqual(["p0", "p1", "p2", "p3"])
		expect(officeLabels(busy).some((l) => l.text === "1/2")).toBe(true)
		busy.time += BOARD_PAGE_MS
		expect(names()).toEqual(["p4", "p5"])
	})

	test("dragging outlines every station, brighter under the pointer, and hangs the agent from it", () => {
		const { state, canvas } = stage([
			{ id: "a", color: "#ff0000", activity: activity("thinking") },
			{ id: "b", activity: activity("thinking") },
		])
		const tests = state.layout.stations.find((s) => s.station.id === "tests")?.rect
		const coffee = state.layout.stations.find((s) => s.station.id === "coffee")?.rect
		drawOffice(state, canvas, theme)
		expect(at(canvas, (tests?.x ?? 0) - 1, (tests?.y ?? 0) - 1)).not.toBe(theme.accent)

		const a = state.actors.find((x) => x.id === "a")
		const from = { px: Math.round(a?.x ?? 0) + 4, py: Math.round(a?.y ?? 0) + 5 }
		const to = { px: (tests?.x ?? 0) + 6, py: (tests?.y ?? 0) + 6 }
		pointer(state, { type: "down", ...from, inside: true, time: 0 }, null)
		pointer(state, { type: "drag", px: from.px + 4, py: from.py + 4, inside: true, time: 1 }, null)
		pointer(state, { type: "drag", ...to, inside: true, time: 2 }, null)
		drawOffice(state, canvas, theme)
		expect(at(canvas, (tests?.x ?? 0) - 1, (tests?.y ?? 0) - 1)).toBe(theme.accentBright)
		expect(at(canvas, (coffee?.x ?? 0) - 1, (coffee?.y ?? 0) - 1)).toBe(theme.accent)
		// the dragged agent's shirt is at the pointer, with a shadow below it
		expect(at(canvas, to.px, to.py + 2)).toBe(0xff0000)
		expect(at(canvas, to.px, to.py + 6)).toBe(0x000000)
	})

	test("selected agents get accent brackets, hovered ones dim ones", () => {
		const { state, canvas } = stage([
			{ id: "a", activity: activity("thinking") },
			{ id: "b", activity: activity("thinking") },
		])
		const [a, b] = [state.actors[0], state.actors[1]]
		state.selected = "a"
		state.hovered = "b"
		drawOffice(state, canvas, theme)
		expect(at(canvas, Math.round(a?.x ?? 0) - 1, Math.round(a?.y ?? 0) - 1)).toBe(theme.accent)
		expect(at(canvas, Math.round(b?.x ?? 0) - 1, Math.round(b?.y ?? 0) - 1)).toBe(theme.fgDim)
	})

	test("an envelope in flight is drawn above the desks", () => {
		const { state, canvas } = stage([
			{ id: "a", activity: activity("thinking") },
			{ id: "b", activity: activity("thinking") },
		])
		state.envelopes.push({ fromX: 5, fromY: 20, toX: 5, toY: 20, t: 0.5 })
		drawOffice(state, canvas, theme)
		// 5 × 3 envelope centred on the point, lifted by the 8 px arc
		expect(at(canvas, 5, 11)).toBe(0xededed)
	})

	test("agents walking out and canvases larger than the room do not break drawing", () => {
		const { state } = stage([{ id: "a", activity: activity("thinking") }])
		leave(state, "a")
		const big = createCanvas(140, 90, 0xff00ff)
		drawOffice(state, big, theme)
		const small = createCanvas(30, 20, 0xff00ff)
		drawOffice(state, small, theme)
		expect(small.px.includes(0xff00ff)).toBe(false)
	})
})

describe("officeLabels", () => {
	test("under each desk: the name in its colour, then what the agent is doing", () => {
		const { state } = stage([
			{ id: "castor", color: "#f7c6d9", activity: activity("editing") },
			{ id: "pollux", color: "#c6e7f7", activity: activity("waiting") },
		])
		state.selected = "pollux"
		const labels = officeLabels(state)
		const find = (text: string) => labels.find((l) => l.text === text)
		const first = state.layout.cells[0] ?? { x: -1, y: -1, w: -1, h: -1 }
		expect(find("castor")).toEqual({
			x: first.x,
			y: first.y + first.h - 2,
			width: 6,
			text: "castor",
			color: 0xf7c6d9,
			bold: true,
			bg: undefined,
		})
		expect(find("editing")).toMatchObject({ x: first.x + 7, y: first.y + first.h - 2 })
		expect(find("editing")?.color).toBe(theme.fgMuted)
		expect(find("pollux")).toMatchObject({ bg: theme.surfaceHi, color: 0xc6e7f7 })
		// an agent that needs you walks to the phone, and its label still says so
		expect(find("needs you")).toMatchObject({ color: theme.accent, bold: true })
	})

	test("an agent at a station: its desk label says where, and the station's chip lights up", () => {
		const { state } = stage([{ id: "castor", activity: activity("thinking") }])
		sendToStation(state, "castor", "tests", 0)
		const labels = officeLabels(state)
		expect(labels.find((l) => l.text === "tests")).toMatchObject({
			color: theme.fg,
			bold: true,
		})
		expect(labels.find((l) => /^\d tests$/.test(l.text))).toMatchObject({
			bg: theme.accent,
			color: theme.bg,
		})
		expect(labels.find((l) => /^\d pause$/.test(l.text))?.bg).toBe(theme.surfaceHi)
	})

	test("long ids are cut to the cell", () => {
		const { state } = stage([{ id: "a-very-long-pane-name", activity: activity("thinking") }])
		const label = officeLabels(state).find((l) => l.text.startsWith("a-very"))
		expect(label?.text).toHaveLength(label?.width ?? 0)
		expect(label?.text.endsWith("…")).toBe(true)
	})

	test("every station gets a `key label` chip: tiles under their slot, x for the door", () => {
		const { state } = stage([{ id: "a", activity: activity("thinking") }])
		const labels = officeLabels(state)
		for (const slot of state.layout.stations) {
			const { rect, station } = slot
			if (rect === state.layout.board || rect === state.layout.door) continue
			const chip = labels.find((l) => l.text.endsWith(station.label) && l.y === rect.y + rect.h)
			expect(chip).toMatchObject({ color: theme.fg, bg: theme.surfaceHi })
			// a chip stays under its tile: left-aligned on the left, right-aligned on the right
			if (rect.x > state.layout.w / 2) {
				expect((chip?.x ?? 0) + (chip?.width ?? 0)).toBe(rect.x + rect.w)
			} else expect(chip?.x).toBe(rect.x)
			expect(chip?.width).toBeLessThanOrEqual(10)
		}
		expect(labels.find((l) => l.text === "x dismiss")?.x).toBe(state.layout.door?.x)
		expect(labels.find((l) => l.text === "1 todos")).toBeDefined()
		for (const l of labels) expect(l.y % 2).toBe(0)
	})

	test("panes without a desk are counted in the last desk", () => {
		const layout = layoutOffice(64, 44, DEFAULT_STATIONS, 10)
		if (!layout) throw new Error("room too small")
		const state = createOffice(layout)
		const panes = layout.capacity + 3
		syncActors(
			state,
			Array.from({ length: panes }, (_, i) => ({ id: `p${i}`, activity: activity("thinking") })),
			NOW,
		)
		const last = layout.cells[layout.capacity - 1]
		const more = officeLabels(state).find((l) => l.text === "+4")
		expect(more).toMatchObject({
			x: last?.x,
			y: (last?.y ?? 0) + (last?.h ?? 0) - 2,
			color: theme.fgMuted,
		})
	})

	test("an agent on its way out loses its label", () => {
		const { state } = stage([{ id: "a", activity: activity("thinking") }])
		leave(state, "a")
		expect(officeLabels(state).some((l) => l.text === "a")).toBe(false)
	})
})
