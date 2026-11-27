/**
 * Mouse handling for the office as a pure state machine: feed it pointer events in logical-pixel
 * coordinates and it updates `OfficeState` and returns the effect the caller must carry out (kill
 * a pane, send a prompt, ...). It never talks to a pane itself.
 */

import {
	type Actor,
	actorAt,
	actorById,
	cellAt,
	dropActor,
	endDrag,
	type OfficeState,
	returnHome,
	type StationSlot,
	sendToStation,
	stationAt,
} from "./scene"
import { fillPrompt } from "./stations"

export type OfficeEffect =
	| { type: "dismiss"; pane: string }
	| { type: "interrupt"; pane: string }
	| { type: "prompt"; pane: string; text: string; station: string }
	| { type: "ask"; pane: string }
	| { type: "focus"; pane: string }
	| { type: "board" }
	| { type: "refuse"; message: string }

export interface PointerInput {
	type: "down" | "drag" | "up" | "move" | "out"
	/** Logical-pixel coordinates; may be outside the canvas while dragging. */
	px: number
	py: number
	/** Whether the pointer is over the office canvas. */
	inside: boolean
	/** Event time in ms, on any clock (only differences between events matter). */
	time: number
}

/** A second click on the same actor within this long counts as a double click. */
const DOUBLE_CLICK_MS = 400
/** The pointer has to travel this far (logical px) before a press becomes a drag. */
const DRAG_THRESHOLD = 2

function refusal(actor: Actor): OfficeEffect {
	return {
		type: "refuse",
		message: `${actor.id} is a shell, not an agent — only door, coffee and megaphone apply`,
	}
}

/** What dropping `actor` on `slot` does. Shells can only be dismissed, interrupted or asked. */
export function stationEffect(actor: Actor, slot: StationSlot): OfficeEffect {
	const { station } = slot
	switch (station.action) {
		case "dismiss":
			return { type: "dismiss", pane: actor.id }
		case "interrupt":
			return { type: "interrupt", pane: actor.id }
		case "ask":
			return { type: "ask", pane: actor.id }
		case "prompt":
			if (actor.agent === undefined) return refusal(actor)
			return {
				type: "prompt",
				pane: actor.id,
				text: fillPrompt(station.prompt ?? "", { name: actor.id }),
				station: station.id,
			}
	}
}

/** The agent living at the desk under the point, other than `actor` itself. */
function neighbourAt(state: OfficeState, actor: Actor, px: number, py: number): Actor | undefined {
	const cell = cellAt(state, px, py)
	if (cell < 0) return undefined
	return state.actors.find((a) => a.cell === cell && a.id !== actor.id && a.phase !== "leaving")
}

function pairEffect(actor: Actor, other: Actor, pairPrompt: string): OfficeEffect {
	if (actor.agent === undefined) return refusal(actor)
	return {
		type: "prompt",
		pane: actor.id,
		text: fillPrompt(pairPrompt, { name: actor.id, other: other.id }),
		station: "pair",
	}
}

/** Abandon a drag whose release we never saw: the actor walks back from where it was last held. */
function cancelDrag(state: OfficeState): void {
	const actor = endDrag(state)
	if (actor) returnHome(state, actor)
}

/** What letting go of `actor` at `at` would do, and the station or desk owner it lands on. */
function dropOutcome(
	state: OfficeState,
	actor: Actor,
	at: { px: number; py: number; inside: boolean },
	pairPrompt: string | null,
): { effect: OfficeEffect | null; slot?: StationSlot; other?: Actor } {
	if (!at.inside) return { effect: { type: "dismiss", pane: actor.id } }
	const slot = stationAt(state, at.px, at.py)
	if (slot) return { effect: stationEffect(actor, slot), slot }
	const other = pairPrompt !== null ? neighbourAt(state, actor, at.px, at.py) : undefined
	if (other && pairPrompt !== null) return { effect: pairEffect(actor, other, pairPrompt), other }
	return { effect: null }
}

function release(
	state: OfficeState,
	actor: Actor,
	ev: PointerInput,
	pairPrompt: string | null,
): OfficeEffect | null {
	dropActor(state, actor, ev.px, ev.py)
	const { effect, slot } = dropOutcome(state, actor, ev, pairPrompt)
	// a refused drop is not a visit: the actor just goes back to its desk
	if (slot && effect?.type !== "refuse") sendToStation(state, actor.id, slot.station.id)
	else returnHome(state, actor)
	return effect
}

/** Run one pointer event through the state machine. */
export function pointer(
	state: OfficeState,
	ev: PointerInput,
	pairPrompt: string | null,
): OfficeEffect | null {
	switch (ev.type) {
		case "down": {
			cancelDrag(state)
			const actor = actorAt(state, ev.px, ev.py)
			if (actor) {
				state.press = { actor: actor.id, px: ev.px, py: ev.py }
				state.selected = actor.id
				return null
			}
			state.press = null
			if (stationAt(state, ev.px, ev.py)?.station.id === "board") return { type: "board" }
			state.selected = ""
			return null
		}

		case "drag": {
			if (!state.drag) {
				const press = state.press
				if (!press) return null
				const dx = ev.px - press.px
				const dy = ev.py - press.py
				if (dx * dx + dy * dy < DRAG_THRESHOLD * DRAG_THRESHOLD) return null
				const actor = actorById(state, press.actor)
				if (!actor) {
					state.press = null
					return null
				}
				actor.phase = "dragged"
				state.lastClick = null
				state.drag = { actor: actor.id, px: ev.px, py: ev.py, inside: ev.inside }
			} else {
				state.drag.px = ev.px
				state.drag.py = ev.py
				state.drag.inside = ev.inside
			}
			state.hoverStation = ev.inside ? (stationAt(state, ev.px, ev.py)?.station.id ?? "") : ""
			return null
		}

		case "up": {
			const drag = state.drag
			if (drag) {
				const actor = actorById(state, drag.actor)
				state.drag = null
				state.press = null
				state.hoverStation = ""
				return actor ? release(state, actor, ev, pairPrompt) : null
			}
			const press = state.press
			if (!press) return null
			state.press = null
			if (!actorById(state, press.actor)) return null
			const last = state.lastClick
			if (last && last.actor === press.actor && ev.time - last.time <= DOUBLE_CLICK_MS) {
				state.lastClick = null
				return { type: "focus", pane: press.actor }
			}
			state.lastClick = { actor: press.actor, time: ev.time }
			return null
		}

		case "move": {
			// a move while we think a button is held means the release happened out of sight
			cancelDrag(state)
			state.hovered = ev.inside ? (actorAt(state, ev.px, ev.py)?.id ?? "") : ""
			state.hoverStation = ev.inside ? (stationAt(state, ev.px, ev.py)?.station.id ?? "") : ""
			return null
		}

		case "out":
			state.hovered = ""
			if (!state.drag) state.hoverStation = ""
			return null
	}
}

/** Inspector text for the drag in progress: what releasing here would do. "" when not dragging. */
export function describeDrop(state: OfficeState, pairPrompt: string | null): string {
	const drag = state.drag
	if (!drag) return ""
	const actor = actorById(state, drag.actor)
	if (!actor) return ""
	if (!drag.inside) return `release to dismiss ${actor.id}`

	const { effect, slot, other } = dropOutcome(state, actor, drag, pairPrompt)
	const target = slot?.station.label ?? other?.id ?? ""
	switch (effect?.type) {
		case "refuse":
			return effect.message
		case "dismiss":
			return `release on ${target} → dismiss ${actor.id}`
		case "interrupt":
			return `release on ${target} → interrupt ${actor.id}`
		case "ask":
			return `release on ${target} → type a prompt for ${actor.id}`
		case "prompt":
			return `release on ${target} → ${actor.id}: ${effect.text}`
		default:
			return `release to put ${actor.id} back`
	}
}
