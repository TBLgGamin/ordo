import { truncate } from "../cli/format"
import type { ActivityKind, TodoItem, TodoState, TranscriptView } from "./activity"

export interface TranscriptState {
	/** tool_use id → tool awaiting its result (insertion-ordered). */
	pending: Map<string, { name: string; detail: string }>
	last: "none" | "prompt" | "thinking" | "text" | "result" | "done"
	todos: TodoItem[]
}

export function newTranscriptState(): TranscriptState {
	return { pending: new Map(), last: "none", todos: [] }
}

const DETAIL_MAX = 60

type Json = Record<string, unknown>

function isObj(v: unknown): v is Json {
	return typeof v === "object" && v !== null && !Array.isArray(v)
}

function str(v: unknown): string | undefined {
	return typeof v === "string" && v.trim() !== "" ? v : undefined
}

/** Collapse to one line and cut to the detail budget. */
function oneLine(s: string): string {
	return truncate(s.replace(/\s+/g, " ").trim(), DETAIL_MAX)
}

function baseName(path: string | undefined): string {
	if (!path) return ""
	return path.split(/[\\/]/).filter(Boolean).pop() ?? path
}

function hostOf(url: string | undefined): string {
	if (!url) return ""
	try {
		return new URL(url).hostname
	} catch {
		return url
	}
}

function toolDetail(name: string, input: Json): string {
	switch (name) {
		case "Edit":
		case "Write":
		case "MultiEdit":
		case "NotebookEdit":
			return baseName(str(input.file_path) ?? str(input.notebook_path))
		case "Read":
			return baseName(str(input.file_path))
		case "Bash":
		case "PowerShell":
			return str(input.description) ?? str(input.command)?.split(/\r?\n/)[0] ?? ""
		case "Grep":
		case "Glob":
		case "ToolSearch":
			return str(input.pattern) ?? str(input.query) ?? ""
		case "WebFetch":
		case "WebSearch":
			return hostOf(str(input.url)) || (str(input.query) ?? "")
		case "TaskCreate":
		case "TaskUpdate":
		case "TodoWrite":
		case "EnterPlanMode":
			return str(input.subject) ?? "updating tasks"
		case "Agent":
		case "Task":
			return str(input.description) ?? ""
		case "AskUserQuestion":
			return "has a question for you"
		case "ExitPlanMode":
			return "plan ready for review"
		case "mcp__ordo__send_message":
		case "mcp__ordo__broadcast":
			return `→ ${str(input.to) ?? "everyone"}`
		case "mcp__ordo__wait_for_reply":
		case "mcp__ordo__wait_for_event":
			return "waiting for a reply"
		default:
			return name.startsWith("mcp__") ? name.split("__").pop() || name : name
	}
}

function toolKind(name: string): ActivityKind {
	switch (name) {
		case "Edit":
		case "Write":
		case "MultiEdit":
		case "NotebookEdit":
			return "editing"
		case "Read":
			return "reading"
		case "Grep":
		case "Glob":
		case "ToolSearch":
			return "searching"
		case "WebFetch":
		case "WebSearch":
			return "browsing"
		case "TaskCreate":
		case "TaskUpdate":
		case "TodoWrite":
		case "EnterPlanMode":
			return "planning"
		case "Agent":
		case "Task":
			return "delegating"
		case "AskUserQuestion":
		case "ExitPlanMode":
			return "waiting"
		case "mcp__ordo__send_message":
		case "mcp__ordo__broadcast":
			return "messaging"
		case "mcp__ordo__wait_for_reply":
		case "mcp__ordo__wait_for_event":
			return "idle"
		default:
			return "running"
	}
}

function todoState(status: unknown): TodoState {
	if (status === "in_progress") return "active"
	if (status === "completed") return "done"
	return "pending"
}

function applyTodoEffects(state: TranscriptState, name: string, input: Json): void {
	if (name === "TaskUpdate") {
		const taskId = str(input.taskId)
		if (taskId === undefined) return
		const idx = state.todos.findIndex((t) => t.id === taskId)
		if (idx < 0) return
		const status = input.status
		if (status === "deleted") {
			state.todos.splice(idx, 1)
			return
		}
		const todo = state.todos[idx]
		if (!todo) return
		if (status === "in_progress" || status === "completed" || status === "pending") {
			todo.state = todoState(status)
		}
		const subject = str(input.subject)
		if (subject !== undefined) todo.text = subject
		return
	}
	if (name === "TodoWrite") {
		if (!Array.isArray(input.todos)) return
		const next: TodoItem[] = []
		for (const raw of input.todos) {
			if (!isObj(raw)) continue
			const text = str(raw.content)
			if (text === undefined) continue
			next.push({ id: String(next.length), text, state: todoState(raw.status) })
		}
		state.todos = next
	}
}

function upsertTodo(state: TranscriptState, id: string, text: string): void {
	const existing = state.todos.find((t) => t.id === id)
	if (existing) existing.text = text
	else state.todos.push({ id, text, state: "pending" })
}

/** Fold one JSONL transcript line into `state`. Mutates; never throws. */
export function reduceTranscriptLine(state: TranscriptState, line: string): void {
	try {
		reduce(state, line)
	} catch {
		// a malformed line must never break the tail
	}
}

function reduce(state: TranscriptState, line: string): void {
	const trimmed = line.trim()
	if (trimmed === "") return
	const obj: unknown = JSON.parse(trimmed)
	if (!isObj(obj)) return
	if (obj.type !== "assistant" && obj.type !== "user") return
	if (obj.isSidechain === true || obj.isMeta === true) return
	const message = isObj(obj.message) ? obj.message : undefined
	const content = message?.content

	if (obj.type === "assistant") {
		if (!Array.isArray(content)) return
		for (const block of content) {
			if (!isObj(block)) continue
			if (block.type === "thinking") {
				state.last = "thinking"
			} else if (block.type === "text") {
				state.last = message?.stop_reason === "end_turn" ? "done" : "text"
			} else if (block.type === "tool_use") {
				const id = str(block.id)
				const name = str(block.name)
				if (id === undefined || name === undefined) continue
				const input = isObj(block.input) ? block.input : {}
				state.pending.set(id, { name, detail: toolDetail(name, input) })
				applyTodoEffects(state, name, input)
			}
		}
		return
	}

	// user line
	if (typeof content === "string") {
		state.last = "prompt"
		state.pending.clear()
	} else if (Array.isArray(content)) {
		for (const block of content) {
			if (!isObj(block)) continue
			if (block.type === "text") {
				state.last = "prompt"
				state.pending.clear()
			} else if (block.type === "tool_result") {
				const id = str(block.tool_use_id)
				if (id !== undefined) state.pending.delete(id)
				state.last = "result"
			}
		}
	}
	const result = obj.toolUseResult
	if (isObj(result) && isObj(result.task)) {
		const id = result.task.id
		const subject = result.task.subject
		if (typeof id === "string" && typeof subject === "string") upsertTodo(state, id, subject)
	}
}

/** What the agent is doing right now, from the reduced transcript. */
export function transcriptView(state: TranscriptState): TranscriptView {
	const todos = state.todos.map((t) => ({ ...t }))
	if (state.pending.size > 0) {
		let helpers = 0
		let latest: { name: string; detail: string } | undefined
		for (const entry of state.pending.values()) {
			latest = entry
			if (entry.name === "Agent" || entry.name === "Task") helpers++
		}
		if (latest) {
			return {
				kind: toolKind(latest.name),
				detail: oneLine(latest.detail),
				todos,
				helpers,
			}
		}
	}
	switch (state.last) {
		case "prompt":
		case "thinking":
		case "text":
		case "result":
			return { kind: "thinking", detail: "thinking", todos, helpers: 0 }
		case "done":
			return { kind: "idle", detail: "waiting for you", todos, helpers: 0 }
		default:
			return { kind: "idle", detail: "", todos, helpers: 0 }
	}
}

export const TRANSCRIPT_BACKLOG_BYTES = 16 * 1024 * 1024

/** Incrementally reads a growing Claude Code JSONL transcript by byte offset. */
export class TranscriptTail {
	private offset = 0
	private started = false
	private state = newTranscriptState()
	private readonly decoder = new TextDecoder()

	constructor(private readonly path: string) {}

	/** True when at least one new line was reduced. */
	async poll(): Promise<boolean> {
		const file = Bun.file(this.path)
		let size: number
		try {
			if (!(await file.exists())) return false
			size = file.size
		} catch {
			return false
		}
		if (size < this.offset) {
			this.state = newTranscriptState()
			this.offset = 0
			this.started = true
		}
		let skipToNewline = false
		if (!this.started) {
			this.started = true
			this.offset = Math.max(0, size - TRANSCRIPT_BACKLOG_BYTES)
			skipToNewline = this.offset > 0
		}
		if (size <= this.offset) return false

		let bytes: Uint8Array
		try {
			bytes = await file.slice(this.offset, size).bytes()
		} catch {
			return false
		}
		let start = 0
		if (skipToNewline) {
			const nl = bytes.indexOf(0x0a)
			if (nl < 0) {
				this.offset += bytes.length
				return false
			}
			start = nl + 1
		}
		const end = bytes.lastIndexOf(0x0a)
		if (end < start) {
			// no complete line yet; keep the partial tail for the next poll
			this.offset += start
			return false
		}
		const text = this.decoder.decode(bytes.subarray(start, end + 1))
		this.offset += end + 1
		let reduced = false
		for (const line of text.split("\n")) {
			if (line.trim() === "") continue
			reduceTranscriptLine(this.state, line)
			reduced = true
		}
		return reduced
	}

	view(): TranscriptView {
		return transcriptView(this.state)
	}
}
