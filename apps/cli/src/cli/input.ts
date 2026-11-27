/**
 * What the next key means. `stations`: the station picker is open over the office and owns the
 * arrows, Space, Enter and Esc.
 */
export type InputMode = "none" | "rename" | "confirmDelete" | "prompt" | "confirmKill" | "stations"

export type View = "activity" | "office"

export interface InputState {
	mode: InputMode
	buffer: string
	pendingDelete: string
	pendingKill: string
	promptTarget: string
	hasSession: boolean
	view: View
	/** Saved session highlighted in the sidebar; "" = none. */
	selectedSession: string
	/** Pane highlighted in the office; "" = none. */
	selectedPane: string
}

export interface KeyLike {
	ctrl?: boolean
	shift?: boolean
	name?: string
	sequence?: string
}

export type InputAction =
	| { type: "none" }
	| { type: "redraw" }
	| { type: "status"; message: string }
	| { type: "scroll"; by: number }
	| { type: "selectSession"; delta: number }
	| { type: "view"; view: View }
	| { type: "shutdown" }
	| { type: "focusNext" }
	| { type: "focusPrev" }
	| { type: "new" }
	| { type: "add" }
	| { type: "close" }
	| { type: "toggleLog" }
	| { type: "open"; id: string }
	| { type: "delete"; id: string }
	| { type: "rename"; title: string }
	| { type: "selectPane"; delta: number }
	| { type: "focusPane"; id: string }
	| { type: "station"; index: number }
	| { type: "interruptPane"; id: string }
	| { type: "promptPane"; id: string; text: string }
	| { type: "killPane"; id: string }
	| { type: "toggleBoard" }
	| { type: "openStations" }
	| { type: "closeStations" }
	| { type: "stationCursor"; delta: number }
	| { type: "stationToggle" }

export interface InputResult {
	state: InputState
	action: InputAction
}

function keep(state: InputState, action: InputAction): InputResult {
	return { state, action }
}

function reset(state: InputState, action: InputAction): InputResult {
	return { state: { ...state, mode: "none", buffer: "" }, action }
}

function isPrintable(seq: string | undefined): seq is string {
	return seq !== undefined && seq.length === 1 && seq >= " " && seq !== "\x7f"
}

function sanitize(text: string): string {
	let out = ""
	for (const ch of text) {
		const code = ch.charCodeAt(0)
		if (code >= 0x20 && code !== 0x7f) out += ch
	}
	return out
}

const NO_SESSION_SELECTED: InputAction = { type: "status", message: "· no session selected" }
const NO_AGENT_SELECTED: InputAction = {
	type: "status",
	message: "· select an agent first (←/→ or click)",
}

/** Backspace and printable keys edit the line being typed; null for any other key. */
function typed(state: InputState, key: KeyLike): InputResult | null {
	if (key.name === "backspace") {
		return keep({ ...state, buffer: state.buffer.slice(0, -1) }, { type: "redraw" })
	}
	if (isPrintable(key.sequence)) {
		return keep({ ...state, buffer: state.buffer + key.sequence }, { type: "redraw" })
	}
	return null
}

/** Resting mode in the activity view: the arrows move the sidebar selection, the page keys scroll the log. */
function activityKey(state: InputState, key: KeyLike): InputResult {
	if (key.name === "up") return keep(state, { type: "selectSession", delta: -1 })
	if (key.name === "down") return keep(state, { type: "selectSession", delta: 1 })
	if (key.name === "pageup") return keep(state, { type: "scroll", by: -10 })
	if (key.name === "pagedown") return keep(state, { type: "scroll", by: 10 })
	if (key.name === "tab") return keep(state, { type: key.shift ? "focusPrev" : "focusNext" })
	if (key.name === "return" || key.name === "enter" || key.sequence === "s") {
		if (!state.selectedSession) return keep(state, NO_SESSION_SELECTED)
		return keep(state, { type: "open", id: state.selectedSession })
	}
	if (key.sequence === "q") return keep(state, { type: "shutdown" })
	if (key.sequence === "n") return keep(state, { type: "new" })
	if (key.sequence === "a") return keep(state, { type: "add" })
	if (key.sequence === "c") return keep(state, { type: "close" })
	if (key.sequence === "v") return keep(state, { type: "toggleLog" })
	if (key.sequence === "o") {
		if (!state.hasSession) {
			return keep(state, { type: "status", message: "· open a session to enter the office" })
		}
		return keep(state, { type: "view", view: "office" })
	}
	if (key.sequence === "r") {
		if (!state.hasSession) return keep(state, { type: "status", message: "· no session to rename" })
		return keep({ ...state, mode: "rename", buffer: "" }, { type: "redraw" })
	}
	if (key.sequence === "d") {
		if (!state.selectedSession) return keep(state, NO_SESSION_SELECTED)
		return keep(
			{ ...state, mode: "confirmDelete", buffer: "", pendingDelete: state.selectedSession },
			{ type: "redraw" },
		)
	}
	return keep(state, { type: "none" })
}

/** Resting mode in the office: the selection is a pane, and the keys act on it. */
function officeKey(state: InputState, key: KeyLike): InputResult {
	if (key.name === "tab") return keep(state, { type: key.shift ? "focusPrev" : "focusNext" })
	if (key.name === "escape" || key.sequence === "o") {
		return keep(state, { type: "view", view: "activity" })
	}
	if (key.sequence === "q") return keep(state, { type: "shutdown" })
	if (key.sequence === "a") return keep(state, { type: "add" })
	if (key.name === "left") return keep(state, { type: "selectPane", delta: -1 })
	if (key.name === "right") return keep(state, { type: "selectPane", delta: 1 })
	if (key.sequence === "b") return keep(state, { type: "toggleBoard" })
	if (key.sequence === "s")
		return keep({ ...state, mode: "stations", buffer: "" }, { type: "openStations" })

	// everything below acts on the selected pane
	const id = state.selectedPane
	if (key.name === "return" || key.name === "enter") {
		return keep(state, id ? { type: "focusPane", id } : NO_AGENT_SELECTED)
	}
	if (key.sequence !== undefined && /^[1-9]$/.test(key.sequence)) {
		return keep(state, id ? { type: "station", index: Number(key.sequence) } : NO_AGENT_SELECTED)
	}
	if (key.sequence === "i") {
		return keep(state, id ? { type: "interruptPane", id } : NO_AGENT_SELECTED)
	}
	if (key.sequence === "x") {
		if (!id) return keep(state, NO_AGENT_SELECTED)
		return keep({ ...state, mode: "confirmKill", buffer: "", pendingKill: id }, { type: "redraw" })
	}
	if (key.sequence === "p") {
		if (!id) return keep(state, NO_AGENT_SELECTED)
		return keep({ ...state, mode: "prompt", buffer: "", promptTarget: id }, { type: "redraw" })
	}
	return keep(state, { type: "none" })
}

export function handleKey(state: InputState, key: KeyLike): InputResult {
	if (key.ctrl && key.name === "c") return keep(state, { type: "shutdown" })

	if (state.mode === "confirmDelete") {
		if (key.name === "escape" || key.sequence === "n") return reset(state, { type: "redraw" })
		if (key.sequence === "y" || key.name === "return" || key.name === "enter") {
			return reset(state, { type: "delete", id: state.pendingDelete })
		}
		return keep(state, { type: "none" })
	}

	if (state.mode === "confirmKill") {
		if (key.name === "escape" || key.sequence === "n") return reset(state, { type: "redraw" })
		if (key.sequence === "y" || key.name === "return" || key.name === "enter") {
			return reset(state, { type: "killPane", id: state.pendingKill })
		}
		return keep(state, { type: "none" })
	}

	if (state.mode === "rename") {
		if (key.name === "escape") return reset(state, { type: "redraw" })
		if (key.name === "return" || key.name === "enter") {
			return reset(state, { type: "rename", title: state.buffer })
		}
		return typed(state, key) ?? keep(state, { type: "none" })
	}

	if (state.mode === "prompt") {
		if (key.name === "escape") return reset(state, { type: "redraw" })
		if (key.name === "return" || key.name === "enter") {
			// an empty prompt keeps waiting for text rather than sending nothing
			if (state.buffer.trim() === "") return keep(state, { type: "none" })
			return reset(state, { type: "promptPane", id: state.promptTarget, text: state.buffer })
		}
		return typed(state, key) ?? keep(state, { type: "none" })
	}

	if (state.mode === "stations") {
		if (key.name === "escape" || key.sequence === "s") {
			return reset(state, { type: "closeStations" })
		}
		if (key.name === "up") return keep(state, { type: "stationCursor", delta: -1 })
		if (key.name === "down") return keep(state, { type: "stationCursor", delta: 1 })
		if (key.name === "space" || key.name === "return" || key.name === "enter") {
			return keep(state, { type: "stationToggle" })
		}
		return keep(state, { type: "none" })
	}

	return state.view === "office" ? officeKey(state, key) : activityKey(state, key)
}

export function handlePaste(state: InputState, text: string): InputResult {
	if (state.mode === "rename" || state.mode === "prompt") {
		const clean = sanitize(text)
		if (!clean) return keep(state, { type: "none" })
		return keep({ ...state, buffer: state.buffer + clean }, { type: "redraw" })
	}
	return keep(state, { type: "none" })
}
