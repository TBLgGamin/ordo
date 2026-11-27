import { describe, expect, test } from "bun:test"
import {
	type AgentActivity,
	agentOf,
	deriveActivity,
	screenSignals,
	type TranscriptView,
} from "../src/app/activity"
import type { ManagedPane } from "../src/app/types"

function pane(over: Partial<ManagedPane> = {}): ManagedPane {
	return { id: "castor", kind: "window", status: "connected", createdAt: 0, ...over }
}

const claude = (over: Partial<ManagedPane> = {}): ManagedPane =>
	pane({ agentSession: { agent: "claude", id: "s1" }, foreground: "claude", ...over })

describe("agentOf", () => {
	test("prefers the agent session, then foreground, then the running program", () => {
		expect(agentOf(pane({ agentSession: { agent: "codex", id: "x" }, foreground: "claude" }))).toBe(
			"codex",
		)
		expect(agentOf(pane({ foreground: "claude" }))).toBe("claude")
		expect(agentOf(pane({ foreground: "vim", running: "C:\\bin\\claude.exe --resume" }))).toBe(
			"claude",
		)
		expect(agentOf(pane({ running: "gemini" }))).toBe("gemini")
	})

	test("plain shells and non-agent programs have no agent", () => {
		expect(agentOf(pane())).toBeUndefined()
		expect(agentOf(pane({ foreground: "vim", running: "vim notes.txt" }))).toBeUndefined()
	})

	test("a reported agent session counts only while a program is still in the foreground", () => {
		const session = { agent: "claude", id: "s1" }
		// running as its npm runtime: the hook names the agent
		expect(agentOf(pane({ agentSession: session, foreground: "node" }))).toBe("claude")
		expect(agentOf(pane({ agentSession: session, running: "claude --resume" }))).toBe("claude")
		// the agent quit back to its shell prompt: the stale session no longer counts
		expect(agentOf(pane({ agentSession: session }))).toBeUndefined()
		expect(agentOf(pane({ agentSession: session, running: "git status" }))).toBeUndefined()
	})
})

describe("screenSignals", () => {
	test("detects permission prompts in the last lines", () => {
		for (const text of [
			"Do you want to proceed?",
			"Would you like to continue",
			"Allow this command? (y/n)",
			"Run it? [Y/n]",
			"❯ 1. Yes",
			"Press Enter to continue",
			"waiting for your approval",
		]) {
			expect(screenSignals(`some output\n${text}\n\n`).waiting).toBe(true)
		}
	})

	test("ordinary output is neither waiting nor busy", () => {
		const s = screenSignals("PS C:\\> dir\nfoo.txt\nbar.txt\n")
		expect(s).toEqual({ waiting: false, busy: false, todos: [] })
	})

	test("waiting/busy only look at the last 15 non-empty lines", () => {
		const old = ["Do you want to proceed?", "esc to interrupt"]
		const filler = Array.from({ length: 15 }, (_, i) => `line ${i}`)
		const s = screenSignals([...old, "", ...filler].join("\n"))
		expect(s.waiting).toBe(false)
		expect(s.busy).toBe(false)
		// blank lines do not push a prompt out of the window
		const blanks = ["Do you want to proceed?", ...Array.from({ length: 30 }, () => "")]
		expect(screenSignals(blanks.join("\n")).waiting).toBe(true)
	})

	test("detects the busy footer", () => {
		expect(screenSignals("✻ Working… (3s · esc to interrupt)").busy).toBe(true)
		expect(screenSignals("Press Ctrl+C to stop").busy).toBe(true)
		expect(screenSignals("press esc twice to edit").busy).toBe(false)
	})

	test("parses checklist glyphs into todo states", () => {
		const s = screenSignals(
			[
				"[ ] plain pending",
				"- [x] lower done",
				"* [X] upper done",
				"[~] in flight",
				"☐ box pending",
				"☒ box crossed",
				"  ☑ box checked",
				"✔ heavy tick",
				"✓ tick",
				"□ square",
				"■ filled",
				"◻ white",
				"◼ black",
				"not a todo",
				"[ ] x",
			].join("\n"),
		)
		expect(s.todos.map((t) => t.state)).toEqual([
			"pending",
			"done",
			"done",
			"active",
			"pending",
			"done",
			"done",
			"done",
			"done",
			"pending",
			"done",
			"pending",
			"done",
		])
		expect(s.todos[0]).toEqual({ id: "0", text: "plain pending", state: "pending" })
		expect(s.todos.map((t) => t.id)).toEqual(s.todos.map((_, i) => String(i)))
	})

	test("keeps only the last 20 todos, renumbered", () => {
		const text = Array.from({ length: 25 }, (_, i) => `[ ] task ${i}`).join("\n")
		const s = screenSignals(text)
		expect(s.todos).toHaveLength(20)
		expect(s.todos[0]).toEqual({ id: "0", text: "task 5", state: "pending" })
		expect(s.todos[19]?.text).toBe("task 24")
	})
})

describe("deriveActivity", () => {
	const view: TranscriptView = {
		kind: "editing",
		detail: "app.ts",
		todos: [{ id: "1", text: "t", state: "active" }],
		helpers: 1,
	}
	const screen = {
		waiting: false,
		busy: false,
		todos: [{ id: "0", text: "s", state: "done" as const }],
	}

	test("1: a spawning pane is spawning, even with an agent", () => {
		const a = deriveActivity({
			pane: claude({ status: "spawning" }),
			transcript: view,
			screenChanged: true,
			now: 5,
		})
		expect(a).toMatchObject({ kind: "spawning", detail: "", todos: [], helpers: 0, since: 5 })
	})

	test("2: without an agent: running command or shell", () => {
		expect(deriveActivity({ pane: pane(), screenChanged: true, now: 1 })).toEqual({
			kind: "shell",
			detail: "",
			todos: [],
			helpers: 0,
			since: 1,
		})
		const a = deriveActivity({
			pane: pane({ running: `bun run ${"x".repeat(100)}` }),
			screenChanged: false,
			now: 1,
		})
		expect(a.kind).toBe("running")
		expect(a.detail.length).toBe(60)
		expect(a.agent).toBeUndefined()
	})

	test("3: an agent with a question on screen is waiting; todos prefer the transcript", () => {
		const waiting = { ...screen, waiting: true }
		const a = deriveActivity({
			pane: claude(),
			transcript: view,
			screen: waiting,
			screenChanged: false,
			now: 1,
		})
		expect(a).toMatchObject({ kind: "waiting", detail: "needs your answer", agent: "claude" })
		expect(a.todos).toEqual(view.todos)
		const b = deriveActivity({ pane: claude(), screen: waiting, screenChanged: false, now: 1 })
		expect(b.kind).toBe("waiting")
		expect(b.todos).toEqual(screen.todos)
	})

	test("4: an agent with a transcript uses its view", () => {
		const a = deriveActivity({
			pane: claude(),
			transcript: view,
			screen,
			screenChanged: false,
			now: 1,
		})
		expect(a).toEqual({
			kind: "editing",
			detail: "app.ts",
			agent: "claude",
			todos: view.todos,
			helpers: 1,
			since: 1,
		})
	})

	test("5: without a transcript, the screen decides running vs idle", () => {
		const busy = deriveActivity({
			pane: claude(),
			screen: { ...screen, busy: true },
			screenChanged: false,
			now: 1,
		})
		expect(busy).toMatchObject({ kind: "running", detail: "working" })
		expect(busy.todos).toEqual(screen.todos)
		const changed = deriveActivity({ pane: claude(), screen, screenChanged: true, now: 1 })
		expect(changed).toMatchObject({ kind: "running", detail: "working" })
		const idle = deriveActivity({ pane: claude(), screen, screenChanged: false, now: 1 })
		expect(idle).toMatchObject({ kind: "idle", detail: "" })
		expect(deriveActivity({ pane: claude(), screenChanged: false, now: 1 })).toMatchObject({
			kind: "idle",
			todos: [],
		})
	})

	test("transcript detail is capped at 60 chars", () => {
		const a = deriveActivity({
			pane: claude(),
			transcript: { ...view, detail: "y".repeat(90) },
			screenChanged: false,
			now: 1,
		})
		expect(a.detail.length).toBe(60)
	})

	test("since carries over while the kind is unchanged and resets when it changes", () => {
		const prev: AgentActivity = {
			kind: "editing",
			detail: "old.ts",
			todos: [],
			helpers: 0,
			since: 100,
		}
		const same = deriveActivity({
			pane: claude(),
			transcript: view,
			screenChanged: false,
			prev,
			now: 900,
		})
		expect(same.since).toBe(100)
		const changed = deriveActivity({
			pane: claude(),
			transcript: { ...view, kind: "running" },
			screenChanged: false,
			prev,
			now: 900,
		})
		expect(changed.since).toBe(900)
	})
})
