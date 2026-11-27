import { describe, expect, test } from "bun:test"
import { drawLogo, rasterLogo, wordmarkCols } from "../src/cli/logo"
import { createCanvas } from "../src/cli/pixels"

const at = (a: Float32Array, w: number, x: number, y: number) => a[y * w + x] ?? Number.NaN

describe("rasterLogo symbol", () => {
	const r = rasterLogo("symbol", 32, 32)

	test("the ring is hollow in the middle and solid on its left side", () => {
		expect(at(r.ink, 32, 16, 16)).toBe(0)
		expect(at(r.ink, 32, 3, 16)).toBe(1)
	})

	test("the notch gap holds neither ring nor pane", () => {
		// 256-grid (200, 40) → pixel (27, 2)
		expect(at(r.ink, 32, 27, 2)).toBe(0)
		expect(at(r.pane, 32, 27, 2)).toBe(0)
	})

	test("the pane square is pane-only", () => {
		// 256-grid (184, 72) → pixel (25, 7)
		expect(at(r.pane, 32, 25, 7)).toBe(1)
		expect(at(r.ink, 32, 25, 7)).toBe(0)
	})

	test("coverage stays within [0, 1] and edges are antialiased", () => {
		for (const v of [...r.ink, ...r.pane]) {
			expect(v).toBeGreaterThanOrEqual(0)
			expect(v).toBeLessThanOrEqual(1)
		}
		expect(r.ink.some((v) => v > 0 && v < 1)).toBe(true)
	})
})

describe("rasterLogo wordmark", () => {
	const r = rasterLogo("wordmark", 48, 18)

	test("the d stem is solid at its top, the top-left corner is empty", () => {
		// d stem x 314–340 of 474 → pixel 32–34 at 48 wide
		expect(at(r.ink, 48, 33, 0)).toBe(1)
		expect(at(r.ink, 48, 0, 0)).toBe(0)
	})

	test("both o's carry a pane and the letters carry none", () => {
		const half = (from: number, to: number) => {
			let s = 0
			for (let y = 0; y < 18; y++) for (let x = from; x < to; x++) s += at(r.pane, 48, x, y)
			return s
		}
		expect(half(0, 16)).toBeGreaterThan(0)
		expect(half(36, 48)).toBeGreaterThan(0)
		expect(half(16, 36)).toBe(0)
	})

	test("coverage stays within [0, 1]", () => {
		for (const v of [...r.ink, ...r.pane]) {
			expect(v).toBeGreaterThanOrEqual(0)
			expect(v).toBeLessThanOrEqual(1)
		}
	})
})

test("wordmarkCols keeps the wordmark's aspect ratio", () => {
	expect(wordmarkCols(6)).toBe(32)
	expect(wordmarkCols(5)).toBe(26)
})

describe("drawLogo", () => {
	const colors = { bg: 0x000000, ink: 0xffffff, pane: 0x0000ff, glow: 0xff0000 }
	const r = rasterLogo("symbol", 16, 16)

	test("paints ink, pane and background colours", () => {
		const c = createCanvas(16, 16, 0x123456)
		drawLogo(c, r, 0, 0, colors)
		expect(c.px[8 * 16 + 1]).toBe(0xffffff)
		expect(c.px[8 * 16 + 8]).toBe(0x000000)
		expect(c.px.includes(0x0000ff)).toBe(true)
	})

	test("reveal 0 paints only background, reveal 0.5 only the bottom half", () => {
		const c = createCanvas(16, 16, 0x123456)
		drawLogo(c, r, 0, 0, colors, { reveal: 0 })
		expect(c.px.every((p) => p === 0x000000)).toBe(true)
		drawLogo(c, r, 0, 0, colors, { reveal: 0.5 })
		expect(c.px.slice(0, 8 * 16).every((p) => p === 0x000000)).toBe(true)
		expect(c.px.slice(8 * 16).some((p) => p === 0xffffff)).toBe(true)
	})

	test("sweep tints ink near the sweep column and leaves the far side alone", () => {
		const c = createCanvas(16, 16, 0)
		drawLogo(c, r, 0, 0, colors, { sweep: 1 })
		expect(c.px[8 * 16 + 1]).toBe(0xff0000)
		const ring = c.px[8 * 16 + 14]
		drawLogo(c, r, 0, 0, colors, { sweep: null })
		expect(c.px[8 * 16 + 14]).toBe(ring ?? 0)
	})
})
