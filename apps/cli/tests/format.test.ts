import { describe, expect, test } from "bun:test"
import { paneCountLabel, relativeTime, sessionHeading, truncate } from "../src/cli/format"
import { sessionChunks } from "../src/cli/styled"
import type { SessionState } from "../src/core/session"

describe("relativeTime", () => {
	const ago = (ms: number) => new Date(Date.now() - ms).toISOString()

	test("buckets seconds/minutes/hours/days", () => {
		expect(relativeTime(ago(5_000))).toMatch(/s ago$/)
		expect(relativeTime(ago(5 * 60_000))).toMatch(/m ago$/)
		expect(relativeTime(ago(3 * 3_600_000))).toMatch(/h ago$/)
		expect(relativeTime(ago(2 * 86_400_000))).toMatch(/d ago$/)
	})

	test("returns '?' for an unparseable timestamp", () => {
		expect(relativeTime("not-a-date")).toBe("?")
	})
})

describe("truncate", () => {
	test("leaves short strings untouched", () => {
		expect(truncate("hello", 10)).toBe("hello")
	})
	test("adds an ellipsis past the limit", () => {
		expect(truncate("hello world", 5)).toBe("hell…")
	})
})

describe("session labels", () => {
	const rect = { x: 0, y: 0, w: 1, h: 1 }
	const pane = (id: string) => ({ id, direction: "right" as const, rect })
	const session = (over: Partial<SessionState> = {}): SessionState => ({
		id: "centurion",
		updatedAt: new Date().toISOString(),
		center: rect,
		satellites: [],
		...over,
	})

	test("the heading is the title, or the id when untitled", () => {
		expect(sessionHeading(session({ title: "Ship it" }))).toBe("Ship it")
		expect(sessionHeading(session())).toBe("centurion")
	})

	test("the pane count is pluralized", () => {
		expect(paneCountLabel(session())).toBe("0 panes")
		expect(paneCountLabel(session({ satellites: [pane("a")] }))).toBe("1 pane")
		expect(paneCountLabel(session({ satellites: [pane("a"), pane("b")] }))).toBe("2 panes")
	})
})

describe("sessionChunks", () => {
	const sample: SessionState = {
		id: "centurion",
		updatedAt: new Date().toISOString(),
		center: { x: 0, y: 0, w: 1, h: 1 },
		satellites: [{ id: "optio", direction: "right", rect: { x: 0, y: 0, w: 1, h: 1 } }],
	}

	test("produces chunks and does not throw for a live session", () => {
		expect(sessionChunks(sample, { live: true }).length).toBeGreaterThan(0)
	})

	test("tolerates a satellite with no color", () => {
		expect(() => sessionChunks(sample, { live: false })).not.toThrow()
	})
})
