import { describe, expect, test } from "bun:test"
import { RGBA, TextAttributes, type TextChunk } from "@opentui/core"
import type { AgentActivity } from "../src/app/activity"
import type { LogEntry } from "../src/cli/logstore"
import { logEntryChunks, sessionChunks } from "../src/cli/styled"
import { ACCENT, BG, DANGER, FG, FG_DIM, FG_MUTED, WARN } from "../src/cli/theme"
import type { SessionState } from "../src/core/session"

const textOf = (chunks: TextChunk[]): string => chunks.map((c) => c.text).join("")
const linesOf = (chunks: TextChunk[]): string[] => textOf(chunks).split("\n")
/** The chunk holding exactly `text`. */
const chunkOf = (chunks: TextChunk[], text: string): TextChunk => {
	const found = chunks.find((c) => c.text === text)
	if (!found) throw new Error(`no chunk "${text}" in ${JSON.stringify(chunks.map((c) => c.text))}`)
	return found
}
const rgb = (hex: string) => RGBA.fromHex(hex).toInts().slice(0, 3)
const inkOf = (c: TextChunk) => c.fg?.toInts().slice(0, 3)
const isBold = (c: TextChunk) => ((c.attributes ?? 0) & TextAttributes.BOLD) !== 0

const rect = { x: 0, y: 0, w: 1, h: 1 }
const pane = (id: string, color?: string) => ({ id, direction: "right" as const, rect, color })
const session = (over: Partial<SessionState> = {}): SessionState => ({
	id: "centurion",
	updatedAt: new Date().toISOString(),
	center: rect,
	satellites: [],
	...over,
})
const activity = (kind: AgentActivity["kind"], detail = ""): AgentActivity => ({
	kind,
	detail,
	todos: [],
	helpers: 0,
	since: 0,
})

describe("sessionChunks — the heading", () => {
	test("the live sweep never splits an emoji in a renamed title", () => {
		const chunks = sessionChunks(session({ id: "legate", title: "ship 🚀 release" }), {
			live: true,
			sweep: 5,
		})
		const texts = chunks.map((c) => c.text)
		expect(texts).toContain("🚀")
		expect(texts.some((t) => /^[\uD800-\uDFFF]$/.test(t))).toBe(false)
		expect(textOf(chunks)).toContain("ship 🚀 release")
	})

	test("the sweep colors the heading without changing its text", () => {
		const resting = sessionChunks(session({ title: "ship it" }), { live: true })
		const swept = sessionChunks(session({ title: "ship it" }), { live: true, sweep: 2 })
		expect(linesOf(swept)[0]).toBe(linesOf(resting)[0])
		const glowing = swept.filter((c) => c.text.length === 1 && isBold(c))
		expect(new Set(glowing.map((c) => c.fg?.toInts().join())).size).toBeGreaterThan(1)
	})

	test("a swept row that is not live stays at rest", () => {
		const chunks = sessionChunks(session({ title: "ship it" }), { live: false, sweep: 2 })
		expect(chunkOf(chunks, "ship it")).toBeDefined()
	})

	test("the live session is marked with the accent, others are indented", () => {
		const live = sessionChunks(session(), { live: true })
		expect(linesOf(live)[0]).toBe("● centurion")
		const marker = chunkOf(live, "● ")
		expect(inkOf(marker)).toEqual(rgb(ACCENT))
		expect(isBold(marker)).toBe(true)
		expect(linesOf(sessionChunks(session(), { live: false }))[0]).toBe("  centurion")
	})

	test("the heading is the bold primary ink", () => {
		const heading = chunkOf(
			sessionChunks(session({ title: "Ship it" }), { live: false }),
			"Ship it",
		)
		expect(inkOf(heading)).toEqual(rgb(FG))
		expect(isBold(heading)).toBe(true)
	})
})

describe("sessionChunks — the detail line", () => {
	test("a titled session shows its id, pane count and age", () => {
		const s = session({ title: "Ship it", satellites: [pane("optio"), pane("castor")] })
		const chunks = sessionChunks(s, { live: false })
		expect(linesOf(chunks)[0]).toBe("  Ship it")
		const detail = linesOf(chunks)[1] ?? ""
		expect(detail).toMatch(/^ {2}centurion · 2 panes · \d+s ago$/)
		expect(inkOf(chunkOf(chunks, detail))).toEqual(rgb(FG_DIM))
	})

	test("an untitled session leaves the id out of the detail line", () => {
		const chunks = sessionChunks(session({ satellites: [pane("optio")] }), { live: false })
		expect(linesOf(chunks)[1]).toMatch(/^ {2}1 pane · \d+s ago$/)
	})
})

describe("sessionChunks — panes", () => {
	test("each pane gets a line with a dot in its own color", () => {
		const s = session({ satellites: [pane("optio", "#7dd3fc"), pane("castor")] })
		const chunks = sessionChunks(s, { live: false })
		expect(linesOf(chunks).slice(2)).toEqual(["  ● optio", "  ● castor"])
		const dots = chunks.filter((c) => c.text === "●")
		expect(dots.map(inkOf)).toEqual([rgb("#7dd3fc"), rgb(FG_DIM)])
		expect(inkOf(chunkOf(chunks, " optio"))).toEqual(rgb(FG_MUTED))
	})

	test("long pane names are cut", () => {
		const chunks = sessionChunks(session({ satellites: [pane("a".repeat(20))] }), { live: false })
		expect(linesOf(chunks)[2]).toBe(`  ● ${"a".repeat(11)}…`)
	})

	test("a session with no panes has just its two lines", () => {
		expect(linesOf(sessionChunks(session(), { live: true }))).toHaveLength(2)
	})
})

describe("sessionChunks — pane labels on the live session", () => {
	const s = session({ satellites: [pane("optio"), pane("castor")] })
	const paneLines = (chunks: TextChunk[]) => linesOf(chunks).slice(2)

	test("a pane trails what its agent is doing", () => {
		const chunks = sessionChunks(s, {
			live: true,
			activity: (id) => (id === "optio" ? activity("editing", "scene.ts") : undefined),
		})
		expect(paneLines(chunks)).toEqual(["  ● optio scene.ts", "  ● castor"])
		expect(inkOf(chunkOf(chunks, " scene.ts"))).toEqual(rgb(FG_DIM))
	})

	test("without an activity detail the reported status is shown, on one line", () => {
		const chunks = sessionChunks(s, {
			live: true,
			activity: () => activity("idle"),
			statuses: new Map([["optio", { status: "  running\ntests  " }]]),
		})
		expect(paneLines(chunks)).toEqual(["  ● optio running tests", "  ● castor"])
	})

	test("the activity detail wins over the status", () => {
		const chunks = sessionChunks(s, {
			live: true,
			activity: () => activity("reading", "tui.ts"),
			statuses: new Map([["optio", { status: "busy" }]]),
		})
		expect(paneLines(chunks)[0]).toBe("  ● optio tui.ts")
	})

	test("labels are cut to fit the sidebar", () => {
		const chunks = sessionChunks(s, {
			live: true,
			activity: () => activity("running", "a very long detail indeed"),
		})
		expect(paneLines(chunks)[0]).toBe("  ● optio a very long d…")
	})

	test("a pane waiting for the user reads needs you", () => {
		const chunks = sessionChunks(s, {
			live: true,
			activity: (id) => (id === "optio" ? activity("waiting", "needs your answer") : undefined),
			statuses: new Map([["optio", { status: "busy" }]]),
		})
		expect(paneLines(chunks)[0]).toBe("  ● optio needs you")
		const label = chunkOf(chunks, " needs you")
		expect(inkOf(label)).toEqual(rgb(ACCENT))
		expect(isBold(label)).toBe(true)
	})

	test("only the live session shows labels", () => {
		const chunks = sessionChunks(s, {
			live: false,
			activity: () => activity("waiting"),
			statuses: new Map([["optio", { status: "busy" }]]),
		})
		expect(paneLines(chunks)).toEqual(["  ● optio", "  ● castor"])
	})
})

describe("logEntryChunks", () => {
	const entry = (over: Partial<LogEntry> = {}): LogEntry => ({
		ts: new Date(2026, 0, 2, 3, 4, 5).getTime(),
		kind: "user",
		level: "info",
		text: "hello",
		...over,
	})

	test("the user's own lines read brightest, with the prompt marker", () => {
		const chunks = logEntryChunks(entry())
		expect(textOf(chunks)).toBe("› hello")
		expect(inkOf(chunks[0] as TextChunk)).toEqual(rgb(FG))
		expect(isBold(chunks[0] as TextChunk)).toBe(false)
	})

	test("action lines are quieter, event chatter quieter still", () => {
		const action = logEntryChunks(entry({ kind: "action" }))
		const event = logEntryChunks(entry({ kind: "event" }))
		expect(textOf(action)).toBe("· hello")
		expect(textOf(event)).toBe("· hello")
		expect(inkOf(action[0] as TextChunk)).toEqual(rgb(FG_MUTED))
		expect(inkOf(event[0] as TextChunk)).toEqual(rgb(FG_DIM))
	})

	test("warnings take the warning color, errors are bold in the danger color", () => {
		for (const kind of ["user", "action", "event"] as const) {
			const warn = logEntryChunks(entry({ kind, level: "warn" }))[0] as TextChunk
			expect(inkOf(warn)).toEqual(rgb(WARN))
			expect(isBold(warn)).toBe(false)
			const error = logEntryChunks(entry({ kind, level: "error" }))[0] as TextChunk
			expect(inkOf(error)).toEqual(rgb(DANGER))
			expect(isBold(error)).toBe(true)
		}
	})

	test("a leading dot in the text is not doubled up", () => {
		expect(textOf(logEntryChunks(entry({ text: "· no session selected" })))).toBe(
			"› no session selected",
		)
	})

	test("verbose mode prefixes a dim timestamp", () => {
		const chunks = logEntryChunks(entry(), { timestamps: true })
		expect(chunks[0]?.text).toBe("03:04:05 ")
		expect(inkOf(chunks[0] as TextChunk)).toEqual(rgb(FG_DIM))
		expect(textOf(logEntryChunks(entry()))).not.toContain("03:04:05")
	})

	test("a message shows sender → recipient and its text", () => {
		const chunks = logEntryChunks(
			entry({
				kind: "message",
				from: "optio",
				to: "castor",
				text: "line one\n  line   two",
				color: "#7dd3fc",
			}),
		)
		expect(textOf(chunks)).toBe("optio → castor  line one line two")
		expect(inkOf(chunkOf(chunks, "optio"))).toEqual(rgb("#7dd3fc"))
		expect(isBold(chunkOf(chunks, "optio"))).toBe(true)
		expect(inkOf(chunkOf(chunks, " → "))).toEqual(rgb(FG_DIM))
		expect(inkOf(chunkOf(chunks, "castor"))).toEqual(rgb(FG))
		expect(isBold(chunkOf(chunks, "castor"))).toBe(true)
		expect(inkOf(chunkOf(chunks, "  line one line two"))).toEqual(rgb(FG_MUTED))
	})

	test("a sender without a color falls back to the accent; long messages are cut", () => {
		const chunks = logEntryChunks(
			entry({ kind: "message", from: "optio", to: "castor", text: "x".repeat(200) }),
		)
		expect(inkOf(chunkOf(chunks, "optio"))).toEqual(rgb(ACCENT))
		expect(textOf(chunks).endsWith(`${"x".repeat(79)}…`)).toBe(true)
	})

	test("a status shows the pane, its clause and its task", () => {
		const chunks = logEntryChunks(
			entry({ kind: "status", pane: "optio", text: "running tests", task: "ci", color: "#7dd3fc" }),
		)
		expect(textOf(chunks)).toBe("optio · running tests  (task: ci)")
		expect(inkOf(chunkOf(chunks, "optio"))).toEqual(rgb("#7dd3fc"))
		expect(inkOf(chunkOf(chunks, " · running tests"))).toEqual(rgb(FG_MUTED))
		expect(inkOf(chunkOf(chunks, "  (task: ci)"))).toEqual(rgb(FG_DIM))
	})

	test("a cleared status says so and has no task part", () => {
		const chunks = logEntryChunks(entry({ kind: "status", pane: "optio", text: " ", task: "  " }))
		expect(textOf(chunks)).toBe("optio · cleared status")
	})

	test("alpha fades every ink up from the background", () => {
		const fullTilt = [
			entry(),
			entry({ kind: "message", from: "a", to: "b", text: "hi" }),
			entry({ kind: "status", pane: "a", text: "hi", task: "t" }),
		]
		for (const e of fullTilt) {
			const invisible = logEntryChunks(e, { timestamps: true, alpha: 0 })
			expect(invisible.every((c) => inkOf(c)?.join() === rgb(BG).join())).toBe(true)
		}
		const resting = logEntryChunks(entry(), { alpha: 1 })[0] as TextChunk
		const half = logEntryChunks(entry(), { alpha: 0.5 })[0] as TextChunk
		const [bg0 = 0] = rgb(BG)
		const [fg0 = 0] = rgb(FG)
		const [half0 = 0] = inkOf(half) ?? []
		expect(inkOf(resting)).toEqual(rgb(FG))
		expect(half0).toBeGreaterThan(bg0)
		expect(half0).toBeLessThan(fg0)
	})
})
