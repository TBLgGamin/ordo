import { describe, expect, test } from "bun:test"
import { PaneScreen } from "../src/daemon/screen"

const enc = (s: string) => new TextEncoder().encode(s)

describe("PaneScreen text", () => {
	test("reads back what was written once flushed", async () => {
		const s = new PaneScreen(80, 24, 100)
		s.write("AAA")
		s.write(enc("BBB"))
		await s.flush()
		expect(s.text(10)).toBe("AAABBB")
		s.dispose()
	})

	test("returns the last N lines and drops trailing blank ones", async () => {
		const s = new PaneScreen(20, 5, 100)
		s.write("l1\r\nl2\r\nl3\r\nl4\r\nl5\r\nl6\r\nl7\r\n\r\n")
		await s.flush()
		expect(s.text(3)).toBe("l5\nl6\nl7")
		expect(s.text(100)).toBe("l1\nl2\nl3\nl4\nl5\nl6\nl7")
		s.dispose()
	})

	test("reads the alternate screen while a TUI is on it", async () => {
		const s = new PaneScreen(20, 5, 100)
		s.write("shell\r\n\x1b[?1049h\x1b[HTUI")
		await s.flush()
		expect(s.text(10)).toBe("TUI")
		s.dispose()
	})
})

describe("PaneScreen.afterParsed", () => {
	test("runs between chunks: earlier writes are parsed, later ones are not", async () => {
		const s = new PaneScreen(20, 5, 100)
		let seen = ""
		s.write("A")
		s.afterParsed(() => {
			seen = s.text(5)
		})
		s.write("B")
		await s.flush()
		expect(seen).toBe("A")
		expect(s.text(5)).toBe("AB")
		s.dispose()
	})

	test("never runs after dispose, and flush() still resolves", async () => {
		const s = new PaneScreen(20, 5, 100)
		let ran = false
		s.dispose()
		s.afterParsed(() => {
			ran = true
		})
		await s.flush()
		expect(ran).toBe(false)
	})

	test("a flush pending at dispose resolves instead of hanging", async () => {
		const s = new PaneScreen(20, 5, 100)
		s.write("x")
		const pending = s.flush()
		s.dispose()
		await pending
	})
})

describe("PaneScreen.serializeLive", () => {
	test("appends the modes the serialize addon does not replay", async () => {
		const s = new PaneScreen(80, 24, 100)
		s.write("l6\x1b[?9001h\x1b[?25l\x1b[?1006;1000h\x1b[>1u\x1b[5 q")
		await s.flush()
		const live = s.serializeLive()
		expect(live.endsWith("\x1b[?1006h\x1b[?9001h\x1b[5 q\x1b[>1u\x1b[?25l")).toBe(true)
		expect(live).toContain("\x1b[?1000h") // the addon's own mouse mode
		expect(live.startsWith("l6")).toBe(true)
		s.dispose()
	})

	test("forgets modes that were switched off again", async () => {
		const s = new PaneScreen(80, 24, 100)
		s.write("x\x1b[?1006h\x1b[?25l\x1b[?1006l\x1b[?25h")
		await s.flush()
		expect(s.serializeLive()).toBe("x")
		s.dispose()
	})

	test("tracks the kitty keyboard stack: push, pop, replace, or, and-not", async () => {
		const s = new PaneScreen(80, 24, 100)
		s.write("x\x1b[>1u\x1b[>5u")
		await s.flush()
		expect(s.serializeLive()).toBe("x\x1b[>1u\x1b[>5u")
		s.write("\x1b[<u") // pop one
		await s.flush()
		expect(s.serializeLive()).toBe("x\x1b[>1u")
		s.write("\x1b[=2;2u") // OR 2 into the top entry
		await s.flush()
		expect(s.serializeLive()).toBe("x\x1b[>3u")
		s.write("\x1b[=1;3u") // clear bit 1
		await s.flush()
		expect(s.serializeLive()).toBe("x\x1b[>2u")
		s.write("\x1b[=8u") // replace
		await s.flush()
		expect(s.serializeLive()).toBe("x\x1b[>8u")
		s.write("\x1b[<5u") // pop more than there is
		await s.flush()
		expect(s.serializeLive()).toBe("x")
		s.dispose()
	})

	test("RIS forgets every tracked mode", async () => {
		const s = new PaneScreen(80, 24, 100)
		s.write("\x1b[?1006h\x1b[?25l\x1b[>1u\x1b[3 q")
		await s.flush()
		expect(s.serializeLive()).toContain("\x1b[?25l")
		s.write("\x1bcfresh")
		await s.flush()
		expect(s.serializeLive()).toBe("fresh")
		s.dispose()
	})

	test("reproduces a screen with a wrapped, coloured line and scrollback exactly", async () => {
		const a = new PaneScreen(20, 5, 100)
		a.write(`\x1b[31m${"x".repeat(45)}\x1b[0m\r\nl1\r\nl2\r\nl3\r\nl4\r\nl5\r\nl6`)
		await a.flush()
		const live = a.serializeLive()
		expect(live).toContain("\x1b[31m")

		const b = new PaneScreen(20, 5, 100)
		b.write(live)
		await b.flush()
		expect(b.text(100)).toBe(a.text(100))
		expect(a.text(100).split("\n")).toHaveLength(9) // 3 rows for the long line + 6
		a.dispose()
		b.dispose()
	})

	test("includes the alternate screen of a running TUI", async () => {
		const a = new PaneScreen(20, 5, 100)
		a.write("shell\r\n\x1b[?1049h\x1b[HTUI")
		await a.flush()
		const b = new PaneScreen(20, 5, 100)
		b.write(a.serializeLive())
		await b.flush()
		expect(b.text(10)).toBe("TUI")
		b.write("\x1b[?1049l")
		await b.flush()
		expect(b.text(10)).toBe("shell")
		a.dispose()
		b.dispose()
	})
})

describe("PaneScreen.serializeCold", () => {
	test("keeps the normal buffer, drops the alt screen, ends below the last content", async () => {
		const s = new PaneScreen(80, 24, 2000)
		s.write("main\r\n\x1b[?1049hALT")
		await s.flush()
		const cold = s.serializeCold()
		expect(cold).toContain("main")
		expect(cold).not.toContain("ALT")
		expect(cold).not.toContain("?1049h")
		expect(cold.endsWith("\x1b[0m\x1b[1;1H\r\n")).toBe(true)
		s.dispose()
	})

	test("is empty for a screen nothing was written to", () => {
		const s = new PaneScreen(80, 24, 2000)
		expect(s.serializeCold()).toBe("")
		s.dispose()
	})

	test("positions the cursor after the last content row when there is scrollback", async () => {
		const s = new PaneScreen(20, 5, 100)
		let out = ""
		for (let i = 0; i < 12; i++) out += `row${i}\r\n`
		s.write(`${out}PS> `)
		await s.flush()
		const cold = s.serializeCold()
		// The viewport is full, the prompt sits on its last row (5).
		expect(cold.endsWith("PS> \x1b[0m\x1b[5;1H\r\n")).toBe(true)
		expect(cold).toContain("row0")
		s.dispose()
	})

	test("replays into a same-size screen with the history intact and the cursor below it", async () => {
		const a = new PaneScreen(20, 5, 100)
		let out = ""
		for (let i = 0; i < 12; i++) out += `row${i}\r\n`
		a.write(`${out}PS> `)
		await a.flush()

		const b = new PaneScreen(20, 5, 100)
		b.write(a.serializeCold())
		b.write("next")
		await b.flush()
		expect(b.text(100)).toBe(`${a.text(100)}\nnext`)
		a.dispose()
		b.dispose()
	})
})

describe("PaneScreen.resize", () => {
	test("reflows a wrapped line", async () => {
		const s = new PaneScreen(20, 5, 100)
		s.write(`${"x".repeat(45)}\r\nl1`)
		await s.flush()
		s.resize(40, 5)
		expect(s.cols).toBe(40)
		const lines = s.text(100).split("\n")
		expect(lines[0]).toBe("x".repeat(40))
		expect(lines[1]).toBe("xxxxx")
		expect(lines[2]).toBe("l1")
		s.dispose()
	})

	test("clamps to at least one row and ignores non-finite sizes", () => {
		const s = new PaneScreen(20, 5, 100)
		s.resize(30, 0)
		expect(s.rows).toBe(1)
		s.resize(Number.NaN, 9)
		s.resize(12, Number.POSITIVE_INFINITY)
		expect(s.cols).toBe(30)
		expect(s.rows).toBe(1)
		s.dispose()
	})
})

describe("PaneScreen flood protection", () => {
	test("drops writes while more than 16 MiB is still unparsed, then recovers", async () => {
		const s = new PaneScreen(80, 24, 100)
		s.write(new Uint8Array(17 * 1024 * 1024).fill(0x78))
		s.write("DROPPED")
		await s.flush()
		expect(s.text(24)).not.toContain("DROPPED")
		s.write("\r\nKEPT")
		await s.flush()
		expect(s.text(24)).toContain("KEPT")
		s.dispose()
	}, 20000)
})
