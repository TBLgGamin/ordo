import { describe, expect, test } from "bun:test"
import { handleKey, handlePaste, type InputAction, type InputState } from "../src/cli/input"

const base = (over: Partial<InputState> = {}): InputState => ({
	mode: "none",
	buffer: "",
	pendingDelete: "",
	pendingKill: "",
	promptTarget: "",
	hasSession: false,
	view: "activity",
	selectedSession: "",
	selectedPane: "",
	...over,
})

describe("handleKey — resting mode", () => {
	test("q requests shutdown", () => {
		expect(handleKey(base(), { sequence: "q" }).action).toEqual({ type: "shutdown" })
	})

	test("ctrl+c requests shutdown from any mode", () => {
		for (const mode of [
			"none",
			"rename",
			"confirmDelete",
			"prompt",
			"confirmKill",
			"stations",
		] as const) {
			expect(handleKey(base({ mode }), { ctrl: true, name: "c" }).action).toEqual({
				type: "shutdown",
			})
		}
	})

	test("n, a and c start the new, add and close actions", () => {
		expect(handleKey(base(), { sequence: "n" }).action).toEqual({ type: "new" })
		expect(handleKey(base(), { sequence: "a" }).action).toEqual({ type: "add" })
		expect(handleKey(base(), { sequence: "c" }).action).toEqual({ type: "close" })
	})

	test("v toggles the verbose log", () => {
		const r = handleKey(base(), { sequence: "v" })
		expect(r.action).toEqual({ type: "toggleLog" })
		expect(r.state.mode).toBe("none")
	})

	test("tab cycles pane focus forward, shift+tab backward", () => {
		expect(handleKey(base(), { name: "tab" }).action).toEqual({ type: "focusNext" })
		expect(handleKey(base(), { name: "tab", shift: true }).action).toEqual({ type: "focusPrev" })
	})

	test("an unbound key does nothing", () => {
		const r = handleKey(base(), { sequence: "z" })
		expect(r.action).toEqual({ type: "none" })
		expect(r.state).toEqual(base())
	})

	test("r with no session yields a status message, not rename mode", () => {
		const r = handleKey(base({ hasSession: false }), { sequence: "r" })
		expect(r.state.mode).toBe("none")
		expect(r.action).toEqual({ type: "status", message: "· no session to rename" })
	})

	test("r with a session enters rename mode", () => {
		const r = handleKey(base({ hasSession: true, buffer: "stale" }), { sequence: "r" })
		expect(r.state.mode).toBe("rename")
		expect(r.state.buffer).toBe("")
		expect(r.action).toEqual({ type: "redraw" })
	})
})

describe("handleKey — session selection", () => {
	test("up and down move the sidebar selection", () => {
		expect(handleKey(base(), { name: "up" }).action).toEqual({ type: "selectSession", delta: -1 })
		expect(handleKey(base(), { name: "down" }).action).toEqual({ type: "selectSession", delta: 1 })
		const selected = base({ selectedSession: "optio" })
		expect(handleKey(selected, { name: "down" }).action).toEqual({
			type: "selectSession",
			delta: 1,
		})
	})

	test("page up and page down scroll the log", () => {
		expect(handleKey(base(), { name: "pageup" }).action).toEqual({ type: "scroll", by: -10 })
		expect(handleKey(base(), { name: "pagedown" }).action).toEqual({ type: "scroll", by: 10 })
	})

	test("the arrows and page keys leave the other modes alone", () => {
		for (const mode of ["rename", "confirmDelete", "prompt", "confirmKill"] as const) {
			const state = base({ mode, buffer: "abc", pendingDelete: "optio", pendingKill: "optio" })
			for (const name of ["up", "down", "pageup", "pagedown"]) {
				const r = handleKey(state, { name })
				expect(r.action).toEqual({ type: "none" })
				expect(r.state).toEqual(state)
			}
		}
	})
})

describe("handleKey — opening a session", () => {
	test("enter opens the selected session", () => {
		const state = base({ selectedSession: "optio" })
		expect(handleKey(state, { name: "return" }).action).toEqual({ type: "open", id: "optio" })
		expect(handleKey(state, { name: "enter" }).action).toEqual({ type: "open", id: "optio" })
	})

	test("s opens the selected session too", () => {
		const r = handleKey(base({ selectedSession: "optio" }), { sequence: "s" })
		expect(r.action).toEqual({ type: "open", id: "optio" })
		expect(r.state.mode).toBe("none")
	})

	test("enter with nothing selected reports it instead of opening", () => {
		for (const key of [{ name: "return" }, { name: "enter" }, { sequence: "s" }]) {
			const r = handleKey(base(), key)
			expect(r.action).toEqual({ type: "status", message: "· no session selected" })
			expect(r.state).toEqual(base())
		}
	})
})

describe("handleKey — deleting a session", () => {
	test("d arms the confirmation for the selected session", () => {
		const r = handleKey(base({ selectedSession: "optio", buffer: "stale" }), { sequence: "d" })
		expect(r.state.mode).toBe("confirmDelete")
		expect(r.state.pendingDelete).toBe("optio")
		expect(r.state.buffer).toBe("")
		expect(r.state.selectedSession).toBe("optio")
		expect(r.action).toEqual({ type: "redraw" })
	})

	test("d with nothing selected reports it and stays at rest", () => {
		const r = handleKey(base(), { sequence: "d" })
		expect(r.state.mode).toBe("none")
		expect(r.action).toEqual({ type: "status", message: "· no session selected" })
	})

	test("y confirms the delete of the armed session", () => {
		const armed = base({ mode: "confirmDelete", pendingDelete: "optio", selectedSession: "legate" })
		const r = handleKey(armed, { sequence: "y" })
		expect(r.action).toEqual({ type: "delete", id: "optio" })
		expect(r.state.mode).toBe("none")
	})

	test("enter confirms too", () => {
		const armed = base({ mode: "confirmDelete", pendingDelete: "optio" })
		expect(handleKey(armed, { name: "return" }).action).toEqual({ type: "delete", id: "optio" })
	})

	test("n and escape cancel", () => {
		const armed = base({ mode: "confirmDelete", pendingDelete: "optio" })
		for (const key of [{ sequence: "n" }, { name: "escape" }]) {
			const r = handleKey(armed, key)
			expect(r.state.mode).toBe("none")
			expect(r.action).toEqual({ type: "redraw" })
		}
	})

	test("any other key waits for an answer, including q", () => {
		const armed = base({ mode: "confirmDelete", pendingDelete: "optio" })
		for (const sequence of ["q", "x", "d"]) {
			const r = handleKey(armed, { sequence })
			expect(r.action).toEqual({ type: "none" })
			expect(r.state).toEqual(armed)
		}
	})
})

describe("handleKey — the office", () => {
	test("o enters the office when a session is open", () => {
		const r = handleKey(base({ hasSession: true }), { sequence: "o" })
		expect(r.action).toEqual({ type: "view", view: "office" })
		expect(r.state.mode).toBe("none")
	})

	test("o without a session says why it can't", () => {
		const r = handleKey(base({ hasSession: false }), { sequence: "o" })
		expect(r.action).toEqual({ type: "status", message: "· open a session to enter the office" })
	})
})

describe("handleKey — resting mode in the office", () => {
	const office = (over: Partial<InputState> = {}) =>
		base({ view: "office", hasSession: true, selectedPane: "castor", ...over })
	const NO_AGENT: InputAction = {
		type: "status",
		message: "· select an agent first (←/→ or click)",
	}

	test("o and escape go back to the activity view", () => {
		for (const key of [{ sequence: "o" }, { name: "escape" }]) {
			const r = handleKey(office(), key)
			expect(r.action).toEqual({ type: "view", view: "activity" })
			expect(r.state).toEqual(office())
		}
	})

	test("left and right move the pane selection, with or without one", () => {
		for (const selectedPane of ["castor", ""]) {
			const state = office({ selectedPane })
			expect(handleKey(state, { name: "left" }).action).toEqual({ type: "selectPane", delta: -1 })
			expect(handleKey(state, { name: "right" }).action).toEqual({ type: "selectPane", delta: 1 })
		}
	})

	test("enter focuses the selected pane's window", () => {
		expect(handleKey(office(), { name: "return" }).action).toEqual({
			type: "focusPane",
			id: "castor",
		})
		expect(handleKey(office(), { name: "enter" }).action).toEqual({
			type: "focusPane",
			id: "castor",
		})
	})

	test("the digits 1-9 send the selected agent to that station", () => {
		for (const digit of ["1", "2", "5", "9"]) {
			expect(handleKey(office(), { sequence: digit }).action).toEqual({
				type: "station",
				index: Number(digit),
			})
		}
	})

	test("0 and other digit-like keys are not station keys", () => {
		for (const sequence of ["0", "10", "a1"]) {
			const r = handleKey(office(), { sequence })
			expect(r.action.type).not.toBe("station")
		}
		expect(handleKey(office(), { sequence: "0" }).action).toEqual({ type: "none" })
	})

	test("i interrupts the selected pane", () => {
		const r = handleKey(office(), { sequence: "i" })
		expect(r.action).toEqual({ type: "interruptPane", id: "castor" })
		expect(r.state.mode).toBe("none")
	})

	test("x asks before dismissing the selected pane", () => {
		const r = handleKey(office({ buffer: "stale" }), { sequence: "x" })
		expect(r.state.mode).toBe("confirmKill")
		expect(r.state.pendingKill).toBe("castor")
		expect(r.state.buffer).toBe("")
		expect(r.action).toEqual({ type: "redraw" })
	})

	test("p starts typing a prompt for the selected pane", () => {
		const r = handleKey(office({ buffer: "stale" }), { sequence: "p" })
		expect(r.state.mode).toBe("prompt")
		expect(r.state.promptTarget).toBe("castor")
		expect(r.state.buffer).toBe("")
		expect(r.action).toEqual({ type: "redraw" })
	})

	test("enter, the digits, x, i and p need a selected agent", () => {
		const state = office({ selectedPane: "" })
		for (const key of [
			{ name: "return" },
			{ name: "enter" },
			{ sequence: "1" },
			{ sequence: "9" },
			{ sequence: "x" },
			{ sequence: "i" },
			{ sequence: "p" },
		]) {
			const r = handleKey(state, key)
			expect(r.action).toEqual(NO_AGENT)
			expect(r.state).toEqual(state)
		}
	})

	test("b toggles the todo board, with or without a selection", () => {
		expect(handleKey(office(), { sequence: "b" }).action).toEqual({ type: "toggleBoard" })
		expect(handleKey(office({ selectedPane: "" }), { sequence: "b" }).action).toEqual({
			type: "toggleBoard",
		})
	})

	test("a, q, tab and shift+tab work as in the activity view", () => {
		expect(handleKey(office(), { sequence: "a" }).action).toEqual({ type: "add" })
		expect(handleKey(office(), { sequence: "q" }).action).toEqual({ type: "shutdown" })
		expect(handleKey(office(), { name: "tab" }).action).toEqual({ type: "focusNext" })
		expect(handleKey(office(), { name: "tab", shift: true }).action).toEqual({ type: "focusPrev" })
	})

	test("every other key is ignored", () => {
		for (const key of [
			{ sequence: "n" },
			{ sequence: "c" },
			{ sequence: "v" },
			{ sequence: "r" },
			{ sequence: "d" },
			// `s` is not here: in the office it opens the station picker
			{ sequence: "y" },
			{ name: "up" },
			{ name: "down" },
			{ name: "pageup" },
			{ name: "pagedown" },
		]) {
			const r = handleKey(office(), key)
			expect(r.action).toEqual({ type: "none" })
			expect(r.state).toEqual(office())
		}
	})

	test("the office keys do nothing in the activity view", () => {
		for (const sequence of ["x", "i", "p", "b", "1", "5"]) {
			const r = handleKey(base({ hasSession: true, selectedPane: "castor" }), { sequence })
			expect(r.action).toEqual({ type: "none" })
		}
	})
})

describe("handleKey — the station picker", () => {
	const office = (over: Partial<InputState> = {}) =>
		base({ view: "office", hasSession: true, selectedPane: "castor", ...over })
	const picking = (over: Partial<InputState> = {}) => office({ mode: "stations", ...over })

	test("s in the office opens the picker, with or without a selected agent", () => {
		for (const selectedPane of ["castor", ""]) {
			const r = handleKey(office({ selectedPane }), { sequence: "s" })
			expect(r.action).toEqual({ type: "openStations" })
			expect(r.state).toEqual(office({ selectedPane, mode: "stations" }))
		}
	})

	test("s still opens the selected session in the activity view", () => {
		const r = handleKey(base({ selectedSession: "optio" }), { sequence: "s" })
		expect(r.action).toEqual({ type: "open", id: "optio" })
		expect(r.state.mode).toBe("none")
	})

	test("up and down move the cursor and leave the picker open", () => {
		for (const [name, delta] of [
			["up", -1],
			["down", 1],
		] as const) {
			const r = handleKey(picking(), { name })
			expect(r.action).toEqual({ type: "stationCursor", delta })
			expect(r.state).toEqual(picking())
		}
	})

	test("space, enter and return switch the station under the cursor on or off", () => {
		for (const key of [{ name: "space", sequence: " " }, { name: "return" }, { name: "enter" }]) {
			const r = handleKey(picking(), key)
			expect(r.action).toEqual({ type: "stationToggle" })
			expect(r.state).toEqual(picking())
		}
	})

	test("escape and s close the picker and return to rest", () => {
		for (const key of [{ name: "escape" }, { sequence: "s" }]) {
			const r = handleKey(picking({ buffer: "stale" }), key)
			expect(r.action).toEqual({ type: "closeStations" })
			expect(r.state).toEqual(office())
		}
	})

	test("every other key is ignored: no command letter, digit or arrow acts while picking", () => {
		for (const key of [
			{ sequence: "q" },
			{ sequence: "a" },
			{ sequence: "b" },
			{ sequence: "o" },
			{ sequence: "x" },
			{ sequence: "i" },
			{ sequence: "p" },
			{ sequence: "y" },
			{ sequence: "n" },
			{ sequence: "1" },
			{ sequence: "9" },
			{ name: "left" },
			{ name: "right" },
			{ name: "tab" },
			{ name: "tab", shift: true },
			{ name: "pageup" },
			{ name: "backspace" },
		]) {
			const r = handleKey(picking(), key)
			expect(r.action).toEqual({ type: "none" })
			expect(r.state).toEqual(picking())
		}
	})

	test("a paste does nothing while picking", () => {
		const r = handlePaste(picking(), "q\ns")
		expect(r.action).toEqual({ type: "none" })
		expect(r.state).toEqual(picking())
	})

	test("the other modes are not affected by s: it is text while typing, nothing while confirming", () => {
		for (const mode of ["rename", "prompt"] as const) {
			const r = handleKey(office({ mode, buffer: "ab" }), { sequence: "s" })
			expect(r.action).toEqual({ type: "redraw" })
			expect(r.state.mode).toBe(mode)
			expect(r.state.buffer).toBe("abs")
		}
		for (const mode of ["confirmDelete", "confirmKill"] as const) {
			const r = handleKey(office({ mode }), { sequence: "s" })
			expect(r.action).toEqual({ type: "none" })
			expect(r.state.mode).toBe(mode)
		}
	})
})

describe("handleKey — prompt text entry", () => {
	const prompting = (buffer = "") =>
		base({ mode: "prompt", buffer, promptTarget: "castor", view: "office", selectedPane: "castor" })

	test("printable characters append to the buffer, command letters included", () => {
		let state = prompting()
		for (const sequence of ["s", "a", "y", " ", "q", "x", "p", "1"]) {
			const r = handleKey(state, { sequence })
			expect(r.action).toEqual({ type: "redraw" })
			state = r.state
		}
		expect(state.buffer).toBe("say qxp1")
		expect(state.mode).toBe("prompt")
	})

	test("backspace trims the buffer and DEL (0x7f) is not appended", () => {
		expect(handleKey(prompting("abc"), { name: "backspace" }).state.buffer).toBe("ab")
		const r = handleKey(prompting("ab"), { sequence: "\x7f" })
		expect(r.state.buffer).toBe("ab")
		expect(r.action).toEqual({ type: "none" })
	})

	test("escape cancels and clears the buffer", () => {
		const r = handleKey(prompting("say hi"), { name: "escape" })
		expect(r.state.mode).toBe("none")
		expect(r.state.buffer).toBe("")
		expect(r.action).toEqual({ type: "redraw" })
	})

	test("enter sends the prompt to the target pane and returns to rest", () => {
		for (const name of ["return", "enter"]) {
			const r = handleKey(prompting("say hi"), { name })
			expect(r.action).toEqual({ type: "promptPane", id: "castor", text: "say hi" })
			expect(r.state.mode).toBe("none")
			expect(r.state.buffer).toBe("")
		}
	})

	test("enter on a blank prompt keeps waiting", () => {
		for (const buffer of ["", "   "]) {
			const state = prompting(buffer)
			const r = handleKey(state, { name: "return" })
			expect(r.action).toEqual({ type: "none" })
			expect(r.state).toEqual(state)
		}
	})

	test("the target is the pane the prompt was opened for, not the current selection", () => {
		const state = { ...prompting("go"), selectedPane: "pollux" }
		expect(handleKey(state, { name: "return" }).action).toEqual({
			type: "promptPane",
			id: "castor",
			text: "go",
		})
	})

	test("keys without text change nothing", () => {
		const state = prompting("abc")
		for (const key of [{ name: "left" }, { name: "tab" }, { name: "up" }]) {
			const r = handleKey(state, key)
			expect(r.action).toEqual({ type: "none" })
			expect(r.state).toEqual(state)
		}
	})
})

describe("handleKey — confirming a dismissal", () => {
	const armed = () =>
		base({
			mode: "confirmKill",
			pendingKill: "castor",
			view: "office",
			selectedPane: "pollux",
		})

	test("y and enter dismiss the armed pane, not the current selection", () => {
		for (const key of [{ sequence: "y" }, { name: "return" }, { name: "enter" }]) {
			const r = handleKey(armed(), key)
			expect(r.action).toEqual({ type: "killPane", id: "castor" })
			expect(r.state.mode).toBe("none")
		}
	})

	test("n and escape cancel", () => {
		for (const key of [{ sequence: "n" }, { name: "escape" }]) {
			const r = handleKey(armed(), key)
			expect(r.action).toEqual({ type: "redraw" })
			expect(r.state.mode).toBe("none")
		}
	})

	test("any other key waits for an answer, including q and x", () => {
		for (const sequence of ["q", "x", "i", "p", "o"]) {
			const r = handleKey(armed(), { sequence })
			expect(r.action).toEqual({ type: "none" })
			expect(r.state).toEqual(armed())
		}
	})
})

describe("handleKey — rename text entry", () => {
	const renaming = (buffer = "") => base({ mode: "rename", buffer, hasSession: true })

	test("printable characters append to the buffer", () => {
		const r = handleKey(renaming("op"), { sequence: "t" })
		expect(r.state.buffer).toBe("opt")
		expect(r.action).toEqual({ type: "redraw" })
	})

	test("command letters are text while renaming", () => {
		let state = renaming()
		for (const sequence of ["q", "d", "o", "n", "v", "s"]) {
			const r = handleKey(state, { sequence })
			expect(r.action).toEqual({ type: "redraw" })
			state = r.state
		}
		expect(state.buffer).toBe("qdonvs")
		expect(state.mode).toBe("rename")
	})

	test("DEL (0x7f) is not appended", () => {
		const r = handleKey(renaming("op"), { sequence: "\x7f" })
		expect(r.state.buffer).toBe("op")
		expect(r.action).toEqual({ type: "none" })
	})

	test("backspace trims the buffer", () => {
		const r = handleKey(renaming("abc"), { name: "backspace" })
		expect(r.state.buffer).toBe("ab")
	})

	test("escape returns to resting mode and clears the buffer", () => {
		const r = handleKey(renaming("x"), { name: "escape" })
		expect(r.state.mode).toBe("none")
		expect(r.state.buffer).toBe("")
	})

	test("enter emits the rename and resets", () => {
		const r = handleKey(renaming("New title"), { name: "return" })
		expect(r.action).toEqual({ type: "rename", title: "New title" })
		expect(r.state.mode).toBe("none")
		expect(r.state.buffer).toBe("")
	})
})

describe("handlePaste", () => {
	test("pasted text is appended (control chars stripped) while renaming", () => {
		const r = handlePaste(base({ mode: "rename", buffer: "a" }), "b\tc\n")
		expect(r.state.buffer).toBe("abc")
		expect(r.action).toEqual({ type: "redraw" })
	})

	test("a paste of only control characters changes nothing", () => {
		const r = handlePaste(base({ mode: "rename", buffer: "a" }), "\t\n")
		expect(r.state.buffer).toBe("a")
		expect(r.action).toEqual({ type: "none" })
	})

	test("paste in resting mode is ignored (no destructive key firing)", () => {
		const r = handlePaste(base({ mode: "none" }), "q\nnad")
		expect(r.action).toEqual({ type: "none" })
		expect(r.state.mode).toBe("none")
	})

	test("paste while a delete awaits confirmation is ignored", () => {
		const armed = base({ mode: "confirmDelete", pendingDelete: "optio" })
		const r = handlePaste(armed, "y")
		expect(r.action).toEqual({ type: "none" })
		expect(r.state).toEqual(armed)
	})

	test("pasted text is appended (control chars stripped) while typing a prompt", () => {
		const r = handlePaste(base({ mode: "prompt", buffer: "run " }), "bun\ttest\n")
		expect(r.state.buffer).toBe("run buntest")
		expect(r.action).toEqual({ type: "redraw" })
	})

	test("paste while a dismissal awaits confirmation is ignored", () => {
		const armed = base({ mode: "confirmKill", pendingKill: "castor" })
		const r = handlePaste(armed, "y")
		expect(r.action).toEqual({ type: "none" })
		expect(r.state).toEqual(armed)
	})
})
