import { bold, fg, type TextChunk } from "@opentui/core"
import type { AgentActivity } from "../app/activity"
import type { SessionState } from "../core/session"
import { paneCountLabel, relativeTime, sessionHeading, truncate } from "./format"
import { type LogEntry, timeLabel } from "./logstore"
import { ACCENT, BG, DANGER, FG, FG_DIM, FG_MUTED, mixHex, WARN } from "./theme"

// ---------------------------------------------------------------------------
// Sessions sidebar — the styled content of one session row
// ---------------------------------------------------------------------------
/** Terminal columns a pane's name may take in a session row. */
const PANE_NAME_COLS = 12
/** Terminal columns a pane's activity / status label may take in a session row. */
const PANE_LABEL_COLS = 14

/** One line of text with every run of whitespace collapsed. */
function oneLine(text: string): string {
	return text.replace(/\s+/g, " ").trim()
}

/**
 * Styled chunks for ONE session row. Neutral inks carry the structure (heading
 * `FG`, details `FG_DIM`/`FG_MUTED`); the accent marks the live session and a
 * pane that needs the user; each pane's dot keeps its own pane color. The live
 * session's heading is swept by a light band — the caller drives it via `sweep`
 * (a fractional character column; null paints the heading at rest). For the live
 * session each pane also trails a short label: what its agent is doing now
 * (`activity`), else the status it reported (`statuses`).
 */
export function sessionChunks(
	s: SessionState,
	opts: {
		live: boolean
		sweep?: number | null
		activity?: (pane: string) => AgentActivity | undefined
		statuses?: Map<string, { status: string; task?: string }>
	},
): TextChunk[] {
	const { live, sweep, activity, statuses } = opts
	const chunks: TextChunk[] = []
	const newline = () => chunks.push(fg(FG_DIM)("\n"))

	// Heading: the generated title, or the id if not titled yet.
	const heading = sessionHeading(s)
	chunks.push(live ? bold(fg(ACCENT)("● ")) : fg(FG)("  "))
	if (live && sweep !== null && sweep !== undefined) {
		// Code points, not UTF-16 units: emoji in a renamed title must not split.
		const chars = [...heading]
		for (let c = 0; c < chars.length; c++) {
			const glow = Math.max(0, 1 - (Math.abs(c - sweep) / 3) ** 2)
			chunks.push(bold(fg(mixHex(FG, ACCENT, glow))(chars[c] ?? " ")))
		}
	} else {
		chunks.push(bold(fg(FG)(heading)))
	}

	// Details: the id (when the heading is a title), pane count, last save.
	newline()
	const id = s.title ? `${s.id} · ` : ""
	chunks.push(fg(FG_DIM)(`  ${id}${paneCountLabel(s)} · ${relativeTime(s.updatedAt)}`))

	for (const p of s.satellites) {
		newline()
		chunks.push(fg(FG_DIM)("  "))
		chunks.push(fg(p.color ?? FG_DIM)("●"))
		chunks.push(fg(FG_MUTED)(` ${truncate(p.id, PANE_NAME_COLS)}`))
		if (!live) continue
		const act = activity?.(p.id)
		if (act?.kind === "waiting") {
			chunks.push(bold(fg(ACCENT)(" needs you")))
			continue
		}
		const label = oneLine(act?.detail || statuses?.get(p.id)?.status || "")
		if (label) chunks.push(fg(FG_DIM)(` ${truncate(label, PANE_LABEL_COLS)}`))
	}
	return chunks
}

// ---------------------------------------------------------------------------
// Log lines — one entry from the log store, painted at a given intensity
// ---------------------------------------------------------------------------
/**
 * Styled chunks for one log entry. `alpha` fades every ink from the background
 * up to its resting color (1 = fully settled) so freshly appended lines can
 * ease in. The user's own inputs read brightest, actions quieter, chatter
 * quietest; warnings and errors take their signal color; pane names keep their
 * pane color. `timestamps` prefixes the dim HH:MM:SS used in verbose mode.
 */
export function logEntryChunks(
	entry: LogEntry,
	opts: { timestamps?: boolean; alpha?: number } = {},
): TextChunk[] {
	const alpha = opts.alpha ?? 1
	const ink = (hex: string) => fg(alpha >= 1 ? hex : mixHex(BG, hex, alpha))
	const chunks: TextChunk[] = []
	if (opts.timestamps) chunks.push(ink(FG_DIM)(`${timeLabel(entry.ts)} `))

	if (entry.kind === "message") {
		const to = entry.to ?? "?"
		const text = oneLine(entry.text)
		const shown = text.length > 80 ? `${text.slice(0, 79)}…` : text
		chunks.push(bold(ink(entry.color ?? ACCENT)(entry.from ?? "?")))
		chunks.push(ink(FG_DIM)(" → "))
		chunks.push(bold(ink(FG)(to)))
		chunks.push(ink(FG_MUTED)(`  ${shown}`))
		return chunks
	}

	if (entry.kind === "status") {
		const clause = entry.text.trim() === "" ? "cleared status" : oneLine(entry.text)
		chunks.push(bold(ink(entry.color ?? ACCENT)(entry.pane ?? "?")))
		chunks.push(ink(FG_MUTED)(` · ${clause}`))
		if (entry.task && entry.task.trim() !== "")
			chunks.push(ink(FG_DIM)(`  (task: ${oneLine(entry.task)})`))
		return chunks
	}

	// user / action / event lines: the user's own inputs get the prompt marker,
	// everything else the quiet dot; the level can override the kind's ink.
	const line = `${entry.kind === "user" ? "› " : "· "}${entry.text.replace(/^·\s*/, "")}`
	if (entry.level === "error") chunks.push(bold(ink(DANGER)(line)))
	else if (entry.level === "warn") chunks.push(ink(WARN)(line))
	else if (entry.kind === "user") chunks.push(ink(FG)(line))
	else if (entry.kind === "action") chunks.push(ink(FG_MUTED)(line))
	else chunks.push(ink(FG_DIM)(line))
	return chunks
}
