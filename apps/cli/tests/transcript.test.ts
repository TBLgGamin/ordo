import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
	newTranscriptState,
	reduceTranscriptLine,
	TranscriptTail,
	transcriptView,
} from "../src/app/transcript"

const line = (o: unknown): string => JSON.stringify(o)

const toolUse = (id: string, name: string, input: Record<string, unknown>) =>
	line({
		type: "assistant",
		message: { content: [{ type: "tool_use", id, name, input }], stop_reason: "tool_use" },
	})

const toolResult = (id: string, extra: Record<string, unknown> = {}) =>
	line({
		type: "user",
		message: { content: [{ type: "tool_result", tool_use_id: id, content: "ok" }] },
		...extra,
	})

const prompt = (text: string) => line({ type: "user", message: { role: "user", content: text } })

const assistantText = (text: string, stop: string) =>
	line({ type: "assistant", message: { content: [{ type: "text", text }], stop_reason: stop } })

function reduceAll(lines: string[]) {
	const state = newTranscriptState()
	for (const l of lines) reduceTranscriptLine(state, l)
	return state
}

describe("transcript reducer", () => {
	test("empty state is idle with no detail", () => {
		expect(transcriptView(newTranscriptState())).toEqual({
			kind: "idle",
			detail: "",
			todos: [],
			helpers: 0,
		})
	})

	test("a pending Edit is editing with the file's basename; its result goes back to thinking", () => {
		const state = reduceAll([toolUse("t1", "Edit", { file_path: "C:\\proj\\src\\app.ts" })])
		expect(transcriptView(state)).toMatchObject({ kind: "editing", detail: "app.ts" })
		reduceTranscriptLine(state, toolResult("t1"))
		expect(transcriptView(state)).toMatchObject({ kind: "thinking", detail: "thinking" })
	})

	test("end_turn text means waiting for the user; mid-turn text still thinks", () => {
		const state = reduceAll([prompt("go"), assistantText("done", "end_turn")])
		expect(transcriptView(state)).toMatchObject({ kind: "idle", detail: "waiting for you" })
		reduceTranscriptLine(state, prompt("again"))
		expect(transcriptView(state).kind).toBe("thinking")
		reduceTranscriptLine(state, assistantText("hmm", "tool_use"))
		expect(transcriptView(state).kind).toBe("thinking")
	})

	test("a thinking block means thinking", () => {
		const state = reduceAll([
			line({ type: "assistant", message: { content: [{ type: "thinking", thinking: "..." }] } }),
		])
		expect(transcriptView(state).kind).toBe("thinking")
	})

	test("a new user prompt clears tools that never returned", () => {
		const state = reduceAll([toolUse("t1", "Bash", { command: "sleep 100" }), prompt("stop")])
		expect(state.pending.size).toBe(0)
		expect(transcriptView(state).kind).toBe("thinking")
	})

	test("the most recent pending tool wins and tool kinds map per table", () => {
		const cases: Array<[string, Record<string, unknown>, string, string]> = [
			["Bash", { command: "bun test\nnext", description: "Run tests" }, "running", "Run tests"],
			["PowerShell", { command: "git status\nmore" }, "running", "git status"],
			["Read", { file_path: "/a/b/c.md" }, "reading", "c.md"],
			["Grep", { pattern: "foo" }, "searching", "foo"],
			["ToolSearch", { query: "select:x" }, "searching", "select:x"],
			["WebFetch", { url: "https://example.com/a/b" }, "browsing", "example.com"],
			["WebSearch", { query: "bun docs" }, "browsing", "bun docs"],
			["TaskCreate", { subject: "Write tests" }, "planning", "Write tests"],
			["TodoWrite", { todos: [] }, "planning", "updating tasks"],
			["Agent", { description: "Explore code" }, "delegating", "Explore code"],
			["AskUserQuestion", { questions: [] }, "waiting", "has a question for you"],
			["ExitPlanMode", {}, "waiting", "plan ready for review"],
			["mcp__ordo__send_message", { to: "castor" }, "messaging", "→ castor"],
			["mcp__ordo__broadcast", {}, "messaging", "→ everyone"],
			["mcp__ordo__wait_for_reply", {}, "idle", "waiting for a reply"],
			["mcp__other__lookup", {}, "running", "lookup"],
			["Weird", {}, "running", "Weird"],
		]
		for (const [name, input, kind, detail] of cases) {
			const state = reduceAll([
				toolUse("old", "Read", { file_path: "x.ts" }),
				toolUse("t", name, input),
			])
			expect(transcriptView(state)).toMatchObject({ kind, detail })
		}
	})

	test("details collapse to one line and are cut to 60 chars", () => {
		const state = reduceAll([toolUse("t", "Bash", { description: `a\n  b ${"x".repeat(100)}` })])
		const { detail } = transcriptView(state)
		expect(detail.includes("\n")).toBe(false)
		expect(detail.length).toBe(60)
		expect(detail.startsWith("a b x")).toBe(true)
	})

	test("pending Agent/Task tools count as helpers", () => {
		const state = reduceAll([
			toolUse("a", "Agent", { description: "one" }),
			toolUse("b", "Task", { description: "two" }),
			toolUse("c", "Read", { file_path: "z.ts" }),
		])
		expect(transcriptView(state)).toMatchObject({ kind: "reading", helpers: 2 })
		reduceTranscriptLine(state, toolResult("a"))
		expect(transcriptView(state).helpers).toBe(1)
	})

	test("TaskCreate result plus TaskUpdate drive todo states", () => {
		const state = reduceAll([
			toolUse("c1", "TaskCreate", { subject: "Write code", description: "d", activeForm: "x" }),
			toolResult("c1", { toolUseResult: { task: { id: "1", subject: "Write code" } } }),
			toolUse("c2", "TaskCreate", { subject: "Test it" }),
			toolResult("c2", { toolUseResult: { task: { id: "2", subject: "Test it" } } }),
		])
		expect(transcriptView(state).todos).toEqual([
			{ id: "1", text: "Write code", state: "pending" },
			{ id: "2", text: "Test it", state: "pending" },
		])
		reduceTranscriptLine(state, toolUse("u1", "TaskUpdate", { taskId: "1", status: "in_progress" }))
		expect(transcriptView(state).todos[0]?.state).toBe("active")
		reduceTranscriptLine(
			state,
			toolUse("u2", "TaskUpdate", { taskId: "1", status: "completed", subject: "Wrote code" }),
		)
		expect(transcriptView(state).todos[0]).toEqual({ id: "1", text: "Wrote code", state: "done" })
		reduceTranscriptLine(state, toolUse("u3", "TaskUpdate", { taskId: "2", status: "deleted" }))
		expect(transcriptView(state).todos.map((t) => t.id)).toEqual(["1"])
		// unknown ids are ignored
		reduceTranscriptLine(state, toolUse("u4", "TaskUpdate", { taskId: "99", status: "completed" }))
		expect(transcriptView(state).todos).toHaveLength(1)
	})

	test("TodoWrite replaces the whole list", () => {
		const state = reduceAll([
			toolUse("w1", "TodoWrite", {
				todos: [
					{ content: "a", status: "completed" },
					{ content: "b", status: "in_progress" },
					{ content: "c", status: "pending" },
				],
			}),
		])
		expect(transcriptView(state).todos).toEqual([
			{ id: "0", text: "a", state: "done" },
			{ id: "1", text: "b", state: "active" },
			{ id: "2", text: "c", state: "pending" },
		])
		reduceTranscriptLine(
			state,
			toolUse("w2", "TodoWrite", { todos: [{ content: "only", status: "x" }] }),
		)
		expect(transcriptView(state).todos).toEqual([{ id: "0", text: "only", state: "pending" }])
	})

	test("sidechain, meta, malformed and unrelated lines are ignored", () => {
		const state = reduceAll([
			line({ ...JSON.parse(toolUse("s", "Edit", { file_path: "a.ts" })), isSidechain: true }),
			line({ ...JSON.parse(prompt("meta")), isMeta: true }),
			"{not json",
			"",
			"null",
			line({ type: "summary", summary: "x" }),
			line({ type: "assistant", message: { content: "not an array" } }),
		])
		expect(state.pending.size).toBe(0)
		expect(state.last).toBe("none")
		expect(transcriptView(state).kind).toBe("idle")
	})

	test("view todos are a copy, not the live state", () => {
		const state = reduceAll([
			toolUse("w", "TodoWrite", { todos: [{ content: "a", status: "pending" }] }),
		])
		const view = transcriptView(state)
		const todo = view.todos[0]
		if (todo) todo.state = "done"
		expect(state.todos[0]?.state).toBe("pending")
	})
})

describe("TranscriptTail", () => {
	let dir: string
	let file: string

	beforeEach(() => {
		dir = mkdtempSync(join(tmpdir(), "ordo-transcript-"))
		file = join(dir, "t.jsonl")
	})
	afterEach(() => {
		rmSync(dir, { recursive: true, force: true })
	})

	test("a missing file polls false", async () => {
		const tail = new TranscriptTail(file)
		expect(await tail.poll()).toBe(false)
		expect(tail.view().kind).toBe("idle")
	})

	test("appended complete lines are consumed exactly once", async () => {
		writeFileSync(file, `${toolUse("t1", "Edit", { file_path: "/x/a.ts" })}\n`)
		const tail = new TranscriptTail(file)
		expect(await tail.poll()).toBe(true)
		expect(tail.view()).toMatchObject({ kind: "editing", detail: "a.ts" })
		expect(await tail.poll()).toBe(false)

		appendFileSync(file, `${toolResult("t1")}\n`)
		expect(await tail.poll()).toBe(true)
		expect(tail.view().kind).toBe("thinking")
		expect(await tail.poll()).toBe(false)
	})

	test("a line without a trailing newline is deferred until completed", async () => {
		const full = toolUse("t1", "Read", { file_path: "/x/readme.md" })
		writeFileSync(file, full.slice(0, 30))
		const tail = new TranscriptTail(file)
		expect(await tail.poll()).toBe(false)
		expect(tail.view().kind).toBe("idle")

		appendFileSync(file, full.slice(30))
		expect(await tail.poll()).toBe(false)

		appendFileSync(file, "\n")
		expect(await tail.poll()).toBe(true)
		expect(tail.view()).toMatchObject({ kind: "reading", detail: "readme.md" })
	})

	test("multi-byte characters survive a partial write", async () => {
		const full = toolUse("t1", "Edit", { file_path: "/x/naïve—é.ts" })
		const bytes = Buffer.from(`${full}\n`)
		const cut = bytes.indexOf(0xc3) + 1 // split inside the first two-byte sequence
		writeFileSync(file, bytes.subarray(0, cut))
		const tail = new TranscriptTail(file)
		expect(await tail.poll()).toBe(false)
		appendFileSync(file, bytes.subarray(cut))
		expect(await tail.poll()).toBe(true)
		expect(tail.view().detail).toBe("naïve—é.ts")
	})

	test("truncating the file resets the state", async () => {
		writeFileSync(
			file,
			`${toolUse("t1", "Edit", { file_path: "/x/a.ts" })}\n${toolResult("t1")}\n${assistantText("ok", "end_turn")}\n`,
		)
		const tail = new TranscriptTail(file)
		await tail.poll()
		expect(tail.view().detail).toBe("waiting for you")

		writeFileSync(file, `${toolUse("n1", "Grep", { pattern: "q" })}\n`)
		expect(await tail.poll()).toBe(true)
		expect(tail.view()).toMatchObject({ kind: "searching", detail: "q" })
	})
})
