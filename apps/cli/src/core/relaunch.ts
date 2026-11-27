/**
 * Pure helpers that turn what a pane was running into the command to re-run on restore.
 * No I/O: the daemon, the orchestrator and the tests all share this one decision.
 */

import { AGENT_PROGRAMS } from "./config"

export interface AgentSession {
	agent: string
	id: string
	transcript?: string
}

export interface RelaunchInput {
	/** Exact command line that was executing (shell integration), if known. */
	running?: string
	/** Whitelisted foreground program found by the process scan, if any. */
	foreground?: string
	/** Conversation the agent reported through its own hook. */
	agentSession?: AgentSession
	/** The reported conversation has no content yet, so there is nothing to resume. */
	fresh?: boolean
}

/** Split on unquoted whitespace; '…' and "…" stay inside their token (quotes kept). */
export function tokenize(cmd: string): string[] {
	const out: string[] = []
	let cur = ""
	let quote: string | null = null
	for (const ch of cmd) {
		if (quote) {
			cur += ch
			if (ch === quote) quote = null
		} else if (ch === "'" || ch === '"') {
			quote = ch
			cur += ch
		} else if (/\s/.test(ch)) {
			if (cur !== "") out.push(cur)
			cur = ""
		} else {
			cur += ch
		}
	}
	if (cur !== "") out.push(cur)
	return out
}

/** Remove the quote delimiters from a token, keeping the quoted text. */
export function unquote(token: string): string {
	let out = ""
	let quote: string | null = null
	for (const ch of token) {
		if (quote) {
			if (ch === quote) quote = null
			else out += ch
		} else if (ch === "'" || ch === '"') {
			quote = ch
		} else {
			out += ch
		}
	}
	return out
}

/** Lowercased program name of a command line: no path, no extension, no leading `&`. */
export function programOf(cmd: string): string | undefined {
	const tokens = tokenize(cmd)
	const first = tokens[0] === "&" ? tokens[1] : tokens[0]
	if (first === undefined) return undefined
	const base = unquote(first).split(/[\\/]/).pop() ?? ""
	const name = base.toLowerCase().replace(/\.(exe|cmd|bat|ps1|sh)$/, "")
	return name === "" ? undefined : name
}

/**
 * True when the line is one plain command: no chaining, pipes, redirection, command
 * substitution or newlines. One leading `& ` (PowerShell call operator) is allowed.
 */
export function isSimpleCommand(cmd: string): boolean {
	if (/[\r\n]/.test(cmd)) return false
	const text = cmd.replace(/^\s*&\s+/, "")
	let quote: string | null = null
	for (let i = 0; i < text.length; i++) {
		const ch = text[i]
		if (quote === "'") {
			if (ch === "'") quote = null
			continue
		}
		if (ch === "`") return false
		if (ch === "$" && text[i + 1] === "(") return false
		if (quote === '"') {
			if (ch === '"') quote = null
			continue
		}
		if (ch === "'" || ch === '"') {
			quote = ch
			continue
		}
		if (ch === ";" || ch === "|" || ch === "&" || ch === "<" || ch === ">") return false
	}
	return true
}

interface ResumeSpec {
	style: "flag" | "subcommand"
	latest: string
	markers: readonly string[]
}

const RESUME: Readonly<Record<string, ResumeSpec>> = {
	claude: {
		style: "flag",
		latest: "--continue",
		markers: ["--continue", "-c", "--resume", "-r", "--session-id", "--from-pr"],
	},
	codex: { style: "subcommand", latest: "resume --last", markers: ["resume"] },
	gemini: { style: "flag", latest: "--resume", markers: ["--resume", "-r"] },
	opencode: {
		style: "flag",
		latest: "--continue",
		markers: ["--continue", "-c", "--session", "-s"],
	},
	copilot: { style: "flag", latest: "--continue", markers: ["--continue", "--resume", "-r"] },
	qwen: { style: "flag", latest: "--continue", markers: ["--continue", "-c", "--resume", "-r"] },
	"cursor-agent": {
		style: "subcommand",
		latest: "resume",
		markers: ["resume", "--resume", "--continue"],
	},
	goose: { style: "subcommand", latest: "session --resume", markers: ["--resume", "-r"] },
	amp: { style: "subcommand", latest: "threads continue", markers: ["threads"] },
	droid: { style: "flag", latest: "--resume", markers: ["--resume", "-r"] },
	kilo: { style: "flag", latest: "--continue", markers: ["--continue", "-c", "--session"] },
	kilocode: { style: "flag", latest: "--continue", markers: ["--continue", "-c", "--session"] },
}

const CLAUDE_ID = /^[A-Za-z0-9-]{8,64}$/

/** Strip every flag that selects a conversation, so one `--resume <id>` can be appended. */
function stripClaudeSelectors(rest: string[]): string[] {
	const out: string[] = []
	for (let i = 0; i < rest.length; i++) {
		const t = unquote(rest[i] as string)
		if (t === "--continue" || t === "-c" || t === "--fork-session") continue
		if (t.startsWith("--resume=") || t.startsWith("--session-id=")) continue
		if (t === "--resume" || t === "-r" || t === "--session-id") {
			const next = rest[i + 1]
			if (next !== undefined && !unquote(next).startsWith("-")) i++
			continue
		}
		out.push(rest[i] as string)
	}
	return out
}

/**
 * Rewrite an agent command so it reopens the conversation instead of starting a new one.
 * Quoted arguments containing whitespace (an initial prompt) are dropped so they are
 * not sent a second time.
 */
export function agentResume(cmd: string, session?: AgentSession, fresh?: boolean): string {
	const tokens = tokenize(cmd)
	const headLen = tokens[0] === "&" ? 2 : 1
	const head = tokens.slice(0, headLen)
	const rest = tokens.slice(headLen).filter((t) => !/\s/.test(unquote(t)))
	const agent = programOf(cmd)
	const spec = agent === undefined ? undefined : RESUME[agent]
	if (agent === undefined || !spec) return [...head, ...rest].join(" ")

	if (agent === "claude" && session?.agent === "claude" && CLAUDE_ID.test(session.id)) {
		const kept = stripClaudeSelectors(rest)
		return (fresh ? [...head, ...kept] : [...head, ...kept, "--resume", session.id]).join(" ")
	}

	const resuming = rest.some((t) => {
		const u = unquote(t)
		return spec.markers.some((m) => u === m || u.startsWith(`${m}=`))
	})
	if (resuming) return [...head, ...rest].join(" ")

	if (spec.style === "flag") return [...head, ...rest, spec.latest].join(" ")
	const keepRest = rest.every((t) => unquote(t).startsWith("-"))
	return [...head, spec.latest, ...(keepRest ? rest : [])].join(" ")
}

/**
 * The command to re-run for a restored pane, or undefined to leave a plain shell.
 * An exact `running` line wins; with no integration only the bare foreground program
 * is known, so agents resume their latest conversation and others relaunch bare.
 */
export function relaunchCommand(
	input: RelaunchInput,
	allow: ReadonlySet<string>,
): string | undefined {
	const run = input.running?.trim() || undefined
	if (run && isSimpleCommand(run)) {
		const prog = programOf(run)
		if (prog !== undefined && allow.has(prog)) {
			return AGENT_PROGRAMS.has(prog) ? agentResume(run, input.agentSession, input.fresh) : run
		}
	}
	const fg = input.foreground?.toLowerCase()
	if (fg && allow.has(fg) && (run === undefined || AGENT_PROGRAMS.has(fg))) {
		return AGENT_PROGRAMS.has(fg) ? agentResume(fg, input.agentSession, input.fresh) : fg
	}
	return undefined
}
