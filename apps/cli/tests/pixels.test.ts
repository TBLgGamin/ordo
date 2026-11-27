import { describe, expect, test } from "bun:test"
import { blit, cellsOf, createCanvas, fillRect, hexToInt, mixInt, setPx } from "../src/cli/pixels"

describe("colour helpers", () => {
	test("hexToInt parses six-digit hex and rejects junk", () => {
		expect(hexToInt("#d6c9f9")).toBe(0xd6c9f9)
		expect(hexToInt("0a0a0a")).toBe(0x0a0a0a)
		expect(hexToInt("nope")).toBe(0)
	})

	test("mixInt blends per channel and clamps t", () => {
		expect(mixInt(0x000000, 0xffffff, 0)).toBe(0x000000)
		expect(mixInt(0x000000, 0xffffff, 1)).toBe(0xffffff)
		expect(mixInt(0x000000, 0xffffff, 0.5)).toBe(0x808080)
		expect(mixInt(0x102030, 0xffffff, -3)).toBe(0x102030)
	})
})

describe("drawing", () => {
	test("setPx and fillRect ignore out-of-bounds writes", () => {
		const c = createCanvas(3, 2, 0)
		setPx(c, -1, 0, 1)
		setPx(c, 3, 0, 1)
		setPx(c, 0, 2, 1)
		fillRect(c, -5, -1, 7, 3, 7)
		expect([...c.px]).toEqual([7, 7, 0, 7, 7, 0])
	})

	test("blit leaves '.' and unknown keys transparent", () => {
		const c = createCanvas(3, 1, 9)
		blit(c, ["a.?"], 0, 0, { a: 1 })
		expect([...c.px]).toEqual([1, 9, 9])
	})

	test("blit with flipX mirrors the sprite", () => {
		const c = createCanvas(3, 1, 0)
		blit(c, ["ab."], 0, 0, { a: 1, b: 2 }, true)
		expect([...c.px]).toEqual([0, 2, 1])
	})

	test("blit clips at the canvas edge", () => {
		const c = createCanvas(2, 1, 0)
		blit(c, ["aaa"], 1, 0, { a: 5 })
		expect([...c.px]).toEqual([0, 5])
	})
})

describe("cellsOf", () => {
	test("pairs rows into top and bottom pixels", () => {
		const c = createCanvas(2, 4, 0)
		c.px.set([1, 2, 3, 4, 5, 6, 7, 8])
		const cells = cellsOf(c, 1)
		expect([cells.cols, cells.rows]).toEqual([2, 2])
		expect([...cells.top]).toEqual([1, 2, 5, 6])
		expect([...cells.bottom]).toEqual([3, 4, 7, 8])
	})

	test("an odd height repeats the last pixel row into the missing bottom", () => {
		const c = createCanvas(1, 3, 0)
		c.px.set([1, 2, 3])
		const cells = cellsOf(c, 1)
		expect(cells.rows).toBe(2)
		expect([...cells.top]).toEqual([1, 3])
		expect([...cells.bottom]).toEqual([2, 3])
	})

	test("scale 2 doubles every pixel in both directions", () => {
		const c = createCanvas(2, 1, 0)
		c.px.set([1, 2])
		const cells = cellsOf(c, 2)
		expect([cells.cols, cells.rows]).toEqual([4, 1])
		expect([...cells.top]).toEqual([1, 1, 2, 2])
		expect([...cells.bottom]).toEqual([1, 1, 2, 2])
	})
})
