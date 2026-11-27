import { truncate } from "../cli/format"
import { AGENT_PROGRAMS } from "../core/config"
import { programOf } from "../core/relaunch"
import type { ManagedPane } from "./types"

export type ActivityKind =
	| "spawning"
	| "shell"
	| "idle"
	| "thinking"
	| "editing"
	| "running"
	| "reading"
	| "searching"
	| "browsing"
	| "planning"
	| "delegating"
	| "messaging"
	| "waiting"

export type TodoState = "pending" | "active" | "done"

export interface TodoItem {
	id: string
	text: string
	state: TodoState
}

export interface AgentActivity {
	kind: ActivityKind
	/** One line, ≤ 60 chars, may be "". */
	detail: string
	/** Agent program ("claude"); undefined = plain shell. */
	agent?: string
	todos: TodoItem[]
	/** Subagents currently running (0 when unknown). */
	helpers: number
	/** Date.now() when `kind` last changed. */
	since: number
}

export interface TranscriptView {
	kind: ActivityKind
	detail: string
	todos: TodoItem[]
	helpers: number
}

export interface ScreenSignals {
	waiting: boolean
	busy: boolean
	todos: TodoItem[]
}

const DETAIL_MAX = 60
const SCREEN_TAIL_LINES = 15
const SCREEN_TODOS_MAX = 20

const WAITING_RE =
	/(do you want to|would you like to|allow (this|command|execution)|\(y\/n\)|\[y\/n\]|press enter to continue|❯\s*1\.\s*yes|waiting for (your )?(input|approval|confirmation))/i
const BUSY_RE = /(esc to (interrupt|cancel)|ctrl\+c to (interrupt|cancel|stop))/i
const TODO_RE = /^\s*(?:[-*]\s*)?(\[[ xX~]\]|[☐☒☑✔✓□■◻◼])\s+(.{2,80})$/
const DONE_GLYPHS: Record<string, true> = {
	"[x]": true,
	"[X]": true,
	"☒": true,
	"☑": true,
	"✔": true,
	"✓": true,
	"■": true,
	"◼": true,
}

/**
 * The agent program running in a pane right now, or undefined for a plain shell. The agent
 * session its hook reported names the agent but outlives it (only the next shell command clears
 * it), so it counts only while the daemon still sees a program in the foreground: the agent
 * itself, or its runtime (`node` for npm installs). A shell back at its prompt reports none.
 */
export function agentOf(pane: ManagedPane): string | undefined {
	const reported = pane.agentSession?.agent
	if (pane.foreground && AGENT_PROGRAMS.has(pane.foreground)) return reported ?? pane.foreground
	if (pane.running) {
		const program = programOf(pane.running)
		if (program && AGENT_PROGRAMS.has(program)) return reported ?? program
	}
	return reported && pane.foreground !== undefined ? reported : undefined
}

/** Heuristics over the last rendered screen text of a pane. */
export function screenSignals(text: string): ScreenSignals {
	const lines = text.split(/\r?\n/)
	const tail = lines.filter((l) => l.trim() !== "").slice(-SCREEN_TAIL_LINES)
	let waiting = false
	let busy = false
	for (const line of tail) {
		if (WAITING_RE.test(line)) waiting = true
		if (BUSY_RE.test(line)) busy = true
	}
	const todos: TodoItem[] = []
	for (const line of lines) {
		const m = TODO_RE.exec(line)
		if (!m) continue
		const glyph = m[1] ?? ""
		const state = DONE_GLYPHS[glyph] ? "done" : glyph === "[~]" ? "active" : "pending"
		todos.push({ id: "", text: (m[2] ?? "").trim(), state })
	}
	const kept = todos.slice(-SCREEN_TODOS_MAX)
	kept.forEach((t, i) => {
		t.id = String(i)
	})
	return { waiting, busy, todos: kept }
}

/** Combine pane metadata, transcript and screen into one activity, first match wins. */
export function deriveActivity(input: {
	pane: ManagedPane
	transcript?: TranscriptView
	screen?: ScreenSignals
	screenChanged: boolean
	prev?: AgentActivity
	now: number
}): AgentActivity {
	const { pane, transcript, screen, screenChanged, prev, now } = input
	const agent = agentOf(pane)
	let kind: ActivityKind
	let detail = ""
	let todos: TodoItem[] = []
	let helpers = 0

	if (pane.status === "spawning") {
		kind = "spawning"
	} else if (!agent) {
		if (pane.running) {
			kind = "running"
			detail = truncate(pane.running, DETAIL_MAX)
		} else {
			kind = "shell"
		}
	} else if (screen?.waiting) {
		kind = "waiting"
		detail = "needs your answer"
		todos = transcript ? transcript.todos : screen.todos
		helpers = transcript?.helpers ?? 0
	} else if (transcript) {
		kind = transcript.kind
		detail = truncate(transcript.detail, DETAIL_MAX)
		todos = transcript.todos
		helpers = transcript.helpers
	} else if (screen?.busy || screenChanged) {
		kind = "running"
		detail = "working"
		todos = screen?.todos ?? []
	} else {
		kind = "idle"
		todos = screen?.todos ?? []
	}

	const out: AgentActivity = {
		kind,
		detail,
		todos,
		helpers,
		since: prev && prev.kind === kind ? prev.since : now,
	}
	if (agent) out.agent = agent
	return out
}
