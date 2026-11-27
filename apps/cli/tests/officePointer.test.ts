import { describe, expect, test } from "bun:test"
import type { ActivityKind, AgentActivity } from "../src/app/activity"
import {
	describeDrop,
	type OfficeEffect,
	type PointerInput,
	pointer,
	stationEffect,
} from "../src/cli/office/pointer"
import {
	type Actor,
	createOffice,
	layoutOffice,
	type OfficeState,
	stepOffice,
	syncActors,
} from "../src/cli/office/scene"
import {
	DEFAULT_PAIR_PROMPT,
	DEFAULT_STATIONS,
	fillPrompt,
	type Station,
} from "../src/cli/office/stations"

const NOW = 1_000_000

function activity(kind: ActivityKind, over: Partial<AgentActivity> = {}): AgentActivity {
	return { kind, detail: "", agent: "claude", todos: [], helpers: 0, since: NOW, ...over }
}

/**
 * 88 × 44: castor, pollux and a plain shell sit at the top row of desks (x 13, 29, 45; y 14).
 * Tiles: coffee (left, y 14), tests (right, y 14), megaphone (left, y 24), save (right, y 24),
 * review (left, y 34), lint (right, y 34), docs and plan on the wall (y 2); the board is mid-wall
 * and the door at the right end of it.
 */
function stage(stations: readonly Station[] = DEFAULT_STATIONS): OfficeState {
	const layout = layoutOffice(88, 44, stations, 3)
	if (!layout) throw new Error("room too small")
	const state = createOffice(layout)
	syncActors(
		state,
		[
			{ id: "castor", color: "#f7c6d9", activity: activity("thinking") },
			{ id: "pollux", color: "#c6e7f7", activity: activity("thinking") },
			{ id: "sh", color: "#c6f7ee", activity: activity("shell", { agent: undefined }) },
		],
		NOW,
	)
	for (let i = 0; i < 2000 && state.actors.some((a) => a.phase !== "home"); i++) {
		stepOffice(state, 16)
	}
	return state
}

function actor(state: OfficeState, id: string): Actor {
	const a = state.actors.find((x) => x.id === id)
	if (!a) throw new Error(`no actor ${id}`)
	return a
}

function station(state: OfficeState, id: string) {
	const s = state.layout.stations.find((x) => x.station.id === id)
	if (!s) throw new Error(`no station ${id}`)
	return s
}

const ev = (type: PointerInput["type"], px: number, py: number, time = 0, inside = true) =>
	({ type, px, py, inside, time }) satisfies PointerInput

const centre = (a: Actor) => ({ px: Math.round(a.x) + 4, py: Math.round(a.y) + 5 })

const middle = (state: OfficeState, id: string) => {
	const r = station(state, id).rect
	return { px: r.x + 6, py: r.y + Math.floor(r.h / 2) }
}

/** Press on `id`, pull it to `to` and let go; returns what the release asked for. */
function dragTo(
	state: OfficeState,
	id: string,
	to: { px: number; py: number },
	pairPrompt: string | null = DEFAULT_PAIR_PROMPT,
	inside = true,
): OfficeEffect | null {
	const from = centre(actor(state, id))
	pointer(state, ev("down", from.px, from.py), pairPrompt)
	pointer(state, ev("drag", from.px + 3, from.py + 3, 10), pairPrompt)
	pointer(state, ev("drag", to.px, to.py, 20, inside), pairPrompt)
	return pointer(state, ev("up", to.px, to.py, 30, inside), pairPrompt)
}

const TESTS_PROMPT = DEFAULT_STATIONS.find((s) => s.id === "tests")?.prompt
/** A point on pollux's desk, the second of the top row. */
const POLLUX_DESK = { px: 36, py: 20 }

describe("clicking", () => {
	test("pressing an agent selects it; pressing the floor clears the selection", () => {
		const state = stage()
		const c = centre(actor(state, "castor"))
		expect(pointer(state, ev("down", c.px, c.py), null)).toBeNull()
		expect(state.selected).toBe("castor")
		expect(state.press?.actor).toBe("castor")
		pointer(state, ev("up", c.px, c.py, 10), null)
		pointer(state, ev("down", 16, 30, 500), null)
		expect(state.selected).toBe("")
		expect(state.press).toBeNull()
	})

	test("a second click on the same agent within 400 ms focuses its window", () => {
		const state = stage()
		const c = centre(actor(state, "castor"))
		pointer(state, ev("down", c.px, c.py, 1000), null)
		expect(pointer(state, ev("up", c.px, c.py, 1050), null)).toBeNull()
		pointer(state, ev("down", c.px, c.py, 1250), null)
		expect(pointer(state, ev("up", c.px, c.py, 1300), null)).toEqual({
			type: "focus",
			pane: "castor",
		})
		// the pair is used up: a third click starts over
		pointer(state, ev("down", c.px, c.py, 1350), null)
		expect(pointer(state, ev("up", c.px, c.py, 1400), null)).toBeNull()
	})

	test("slow second clicks and clicks on different agents do not focus", () => {
		const state = stage()
		const c = centre(actor(state, "castor"))
		const p = centre(actor(state, "pollux"))
		pointer(state, ev("down", c.px, c.py, 0), null)
		pointer(state, ev("up", c.px, c.py, 10), null)
		pointer(state, ev("down", c.px, c.py, 600), null)
		expect(pointer(state, ev("up", c.px, c.py, 610), null)).toBeNull()
		pointer(state, ev("down", p.px, p.py, 700), null)
		expect(pointer(state, ev("up", p.px, p.py, 710), null)).toBeNull()
	})

	test("a wobble of a pixel is still a click, not a drag", () => {
		const state = stage()
		const c = centre(actor(state, "castor"))
		pointer(state, ev("down", c.px, c.py, 0), null)
		pointer(state, ev("drag", c.px + 1, c.py, 5), null)
		expect(state.drag).toBeNull()
		expect(actor(state, "castor").phase).toBe("home")
		pointer(state, ev("up", c.px + 1, c.py, 10), null)
		expect(state.lastClick?.actor).toBe("castor")
	})

	test("pressing the board with nobody in the way asks to open the todo board", () => {
		const state = stage()
		const board = state.layout.board
		expect(pointer(state, ev("down", (board?.x ?? 0) + 5, 6), null)).toEqual({ type: "board" })
	})
})

describe("dragging onto a station", () => {
	test("tests: the agent is sent the tests prompt and goes to the tile", () => {
		const state = stage()
		const effect = dragTo(state, "castor", middle(state, "tests"))
		expect(effect).toEqual({
			type: "prompt",
			pane: "castor",
			station: "tests",
			text: TESTS_PROMPT ?? "",
		})
		const a = actor(state, "castor")
		expect(a.phase).toBe("trip")
		expect(a.tripStation).toBe("tests")
		expect(state.drag).toBeNull()
		expect(state.press).toBeNull()
	})

	test("a station prompt may use {name}", () => {
		const state = stage(
			DEFAULT_STATIONS.map((s) =>
				s.id === "tests" ? { ...s, prompt: "{name}: run the tests" } : s,
			),
		)
		expect(dragTo(state, "castor", middle(state, "tests"))).toMatchObject({
			type: "prompt",
			text: "castor: run the tests",
		})
	})

	test("a shell is refused any prompt station and just walks back", () => {
		const state = stage()
		const effect = dragTo(state, "sh", middle(state, "tests"))
		expect(effect).toEqual({
			type: "refuse",
			message: "sh is a shell, not an agent — only door, coffee and megaphone apply",
		})
		expect(actor(state, "sh").phase).toBe("returning")
	})

	test("coffee interrupts, the megaphone asks, the door dismisses - shells included", () => {
		const state = stage()
		expect(dragTo(state, "castor", middle(state, "coffee"))).toEqual({
			type: "interrupt",
			pane: "castor",
		})
		expect(dragTo(state, "castor", middle(state, "megaphone"))).toEqual({
			type: "ask",
			pane: "castor",
		})
		expect(dragTo(state, "sh", middle(state, "coffee"))).toEqual({ type: "interrupt", pane: "sh" })
		const door = state.layout.door
		expect(dragTo(state, "castor", { px: (door?.x ?? 0) + 4, py: 6 })).toEqual({
			type: "dismiss",
			pane: "castor",
		})
	})

	test("the board takes the same drop as any prompt station", () => {
		const state = stage()
		const board = state.layout.board
		const effect = dragTo(state, "castor", { px: (board?.x ?? 0) + 8, py: 6 })
		expect(effect).toMatchObject({ type: "prompt", pane: "castor", station: "board" })
		expect(actor(state, "castor").tripStation).toBe("board")
	})

	test("a gap one pixel outside a tile still counts as the tile", () => {
		const state = stage()
		const r = station(state, "tests").rect
		expect(dragTo(state, "castor", { px: r.x - 1, py: r.y + 6 })).toMatchObject({
			type: "prompt",
			station: "tests",
		})
	})

	test("tiles on the wall are drop targets too", () => {
		const state = stage()
		expect(station(state, "docs").rect.y).toBe(2)
		expect(dragTo(state, "castor", middle(state, "docs"))).toMatchObject({
			type: "prompt",
			pane: "castor",
			station: "docs",
		})
		expect(actor(state, "castor").tripStation).toBe("docs")
	})

	test("dropping on a tile's label, in the row under it, counts as dropping on the tile", () => {
		const state = stage()
		for (const id of ["tests", "ship", "docs"]) {
			const r = station(state, id).rect
			// both pixel rows of the label's cell row
			for (const py of [r.y + r.h, r.y + r.h + 1]) {
				expect(dragTo(state, "castor", { px: r.x + 3, py })).toMatchObject({
					type: "prompt",
					station: id,
				})
			}
		}
	})
})

describe("dragging elsewhere", () => {
	test("letting go outside the room dismisses, and the agent heads back meanwhile", () => {
		const state = stage()
		const effect = dragTo(state, "castor", { px: -6, py: 12 }, DEFAULT_PAIR_PROMPT, false)
		expect(effect).toEqual({ type: "dismiss", pane: "castor" })
		const a = actor(state, "castor")
		expect(a.phase).toBe("returning")
		expect(a.x).toBeGreaterThanOrEqual(0)
	})

	test("dropping on another agent's desk sends the pair prompt naming both", () => {
		const state = stage()
		const effect = dragTo(state, "castor", POLLUX_DESK)
		expect(effect).toEqual({
			type: "prompt",
			pane: "castor",
			station: "pair",
			text: fillPrompt(DEFAULT_PAIR_PROMPT, { name: "castor", other: "pollux" }),
		})
		expect(actor(state, "castor").phase).toBe("returning")
	})

	test("pairing does nothing when it is switched off, and a shell cannot pair", () => {
		const state = stage()
		expect(dragTo(state, "castor", POLLUX_DESK, null)).toBeNull()
		expect(dragTo(state, "sh", POLLUX_DESK)).toMatchObject({ type: "refuse" })
	})

	test("an agent dropped on its own desk or an empty one just walks back", () => {
		const state = stage()
		const own = centre(actor(state, "castor"))
		expect(dragTo(state, "castor", own)).toBeNull()
		// the second row of desks is empty
		expect(dragTo(state, "castor", { px: 44, py: 36 })).toBeNull()
		expect(actor(state, "castor").phase).toBe("returning")
	})

	test("empty floor: nothing happens and the agent returns to its desk", () => {
		const state = stage()
		expect(dragTo(state, "pollux", { px: 16, py: 30 })).toBeNull()
		const a = actor(state, "pollux")
		expect(a.phase).toBe("returning")
		for (let i = 0; i < 2000 && a.phase !== "home"; i++) stepOffice(state, 16)
		expect(a.phase).toBe("home")
		expect([a.x, a.y]).toEqual([29, 14])
	})

	test("the dragged agent follows the pointer", () => {
		const state = stage()
		const from = centre(actor(state, "castor"))
		pointer(state, ev("down", from.px, from.py), null)
		pointer(state, ev("drag", from.px + 10, from.py + 10, 10), null)
		expect(actor(state, "castor").phase).toBe("dragged")
		pointer(state, ev("drag", 70, 30, 20), null)
		expect(state.drag).toEqual({ actor: "castor", px: 70, py: 30, inside: true })
		pointer(state, ev("drag", 90, 30, 30, false), null)
		expect(state.drag?.inside).toBe(false)
		expect(state.hoverStation).toBe("")
	})

	test("a move after a release we never saw cancels the drag", () => {
		const state = stage()
		const from = centre(actor(state, "castor"))
		pointer(state, ev("down", from.px, from.py), null)
		pointer(state, ev("drag", 50, 36, 10), null)
		expect(state.drag).not.toBeNull()
		expect(pointer(state, ev("move", 52, 36, 20), null)).toBeNull()
		expect(state.drag).toBeNull()
		expect(state.press).toBeNull()
		expect(actor(state, "castor").phase).toBe("returning")
	})

	test("the release that follows a drag-end is ignored", () => {
		const state = stage()
		const tests = middle(state, "tests")
		const first = dragTo(state, "castor", tests)
		expect(first).not.toBeNull()
		const phase = actor(state, "castor").phase
		expect(pointer(state, ev("up", tests.px, tests.py, 31), null)).toBeNull()
		expect(actor(state, "castor").phase).toBe(phase)
	})

	test("an agent that disappears mid-drag leaves nothing behind", () => {
		const state = stage()
		const from = centre(actor(state, "castor"))
		pointer(state, ev("down", from.px, from.py), null)
		pointer(state, ev("drag", 50, 36, 10), null)
		syncActors(
			state,
			[
				{ id: "pollux", activity: activity("thinking") },
				{ id: "sh", activity: activity("shell", { agent: undefined }) },
			],
			NOW,
		)
		expect(state.drag).toBeNull()
		expect(state.press).toBeNull()
		expect(pointer(state, ev("up", 50, 36, 20), null)).toBeNull()
	})
})

describe("hovering", () => {
	test("move tracks the agent and station under the pointer; out clears both", () => {
		const state = stage()
		const c = centre(actor(state, "pollux"))
		pointer(state, ev("move", c.px, c.py), null)
		expect(state.hovered).toBe("pollux")
		const t = middle(state, "tests")
		pointer(state, ev("move", t.px, t.py), null)
		expect(state.hovered).toBe("")
		expect(state.hoverStation).toBe("tests")
		pointer(state, ev("out", 0, 0), null)
		expect(state.hoverStation).toBe("")
	})
})

describe("stationEffect", () => {
	test("maps each action, filling the agent's name into prompts", () => {
		const state = stage()
		const castor = actor(state, "castor")
		const slot = (id: string) => station(state, id)
		expect(stationEffect(castor, slot("door"))).toEqual({ type: "dismiss", pane: "castor" })
		expect(stationEffect(castor, slot("coffee"))).toEqual({ type: "interrupt", pane: "castor" })
		expect(stationEffect(castor, slot("megaphone"))).toEqual({ type: "ask", pane: "castor" })
		expect(stationEffect(castor, slot("ship"))).toMatchObject({
			type: "prompt",
			station: "ship",
			pane: "castor",
		})
	})

	test("shells are refused prompts only", () => {
		const state = stage()
		const sh = actor(state, "sh")
		for (const id of ["tests", "ship", "review", "board"]) {
			expect(stationEffect(sh, station(state, id)).type).toBe("refuse")
		}
		for (const id of ["door", "coffee", "megaphone"]) {
			expect(stationEffect(sh, station(state, id)).type).not.toBe("refuse")
		}
	})
})

describe("describeDrop", () => {
	/** What the inspector says while `id` is held over `to`, in a fresh room. */
	function whileHolding(
		id: string,
		to: { px: number; py: number } | ((state: OfficeState) => { px: number; py: number }),
		pairPrompt: string | null = DEFAULT_PAIR_PROMPT,
		inside = true,
	): string {
		const state = stage()
		const at = typeof to === "function" ? to(state) : to
		const from = centre(actor(state, id))
		pointer(state, ev("down", from.px, from.py), pairPrompt)
		pointer(state, ev("drag", from.px + 3, from.py + 3, 5), pairPrompt)
		pointer(state, ev("drag", at.px, at.py, 10, inside), pairPrompt)
		return describeDrop(state, pairPrompt)
	}

	test("is empty unless something is being dragged", () => {
		expect(describeDrop(stage(), DEFAULT_PAIR_PROMPT)).toBe("")
	})

	test("names the station and what it will send", () => {
		expect(whileHolding("castor", (s) => middle(s, "tests"))).toBe(
			`release on tests → castor: ${TESTS_PROMPT}`,
		)
		expect(whileHolding("castor", (s) => middle(s, "coffee"))).toBe(
			"release on pause → interrupt castor",
		)
		expect(whileHolding("castor", (s) => middle(s, "megaphone"))).toBe(
			"release on ask → type a prompt for castor",
		)
		expect(whileHolding("castor", (s) => middle(s, "door"))).toBe(
			"release on dismiss → dismiss castor",
		)
	})

	test("names the desk owner when pairing, and falls back when pairing is off", () => {
		const pair = fillPrompt(DEFAULT_PAIR_PROMPT, { name: "castor", other: "pollux" })
		expect(whileHolding("castor", POLLUX_DESK)).toBe(`release on pollux → castor: ${pair}`)
		expect(whileHolding("castor", POLLUX_DESK, null)).toBe("release to put castor back")
	})

	test("empty floor puts the agent back; outside the room dismisses", () => {
		expect(whileHolding("castor", { px: 16, py: 30 })).toBe("release to put castor back")
		expect(whileHolding("castor", { px: -4, py: 30 }, DEFAULT_PAIR_PROMPT, false)).toBe(
			"release to dismiss castor",
		)
	})

	test("explains a refusal before it happens", () => {
		expect(whileHolding("sh", (s) => middle(s, "tests"))).toBe(
			"sh is a shell, not an agent — only door, coffee and megaphone apply",
		)
	})
})
