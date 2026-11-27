import { describe, expect, test } from "bun:test"
import { cellToPixel, dissolveShows, officeGeometry } from "../src/cli/office/view"

describe("officeGeometry", () => {
	test("the scale is 1 until the window holds twice the minimum room", () => {
		expect(officeGeometry(88, 22)).toEqual({ scale: 1, w: 88, h: 44 })
		expect(officeGeometry(120, 31)).toEqual({ scale: 1, w: 120, h: 62 })
		// wide enough for 2, one row short of it
		expect(officeGeometry(176, 43)).toEqual({ scale: 1, w: 176, h: 86 })
	})

	test("the scale grows with the scarcer of columns and rows", () => {
		expect(officeGeometry(176, 44)).toEqual({ scale: 2, w: 88, h: 44 })
		// plenty of columns, but rows allow only 2
		expect(officeGeometry(400, 44)).toEqual({ scale: 2, w: 200, h: 44 })
		// plenty of rows, but columns allow only 3
		expect(officeGeometry(300, 100)).toEqual({ scale: 3, w: 100, h: 66 })
	})

	test("the logical canvas is always even, so rectangles land on whole cells", () => {
		for (const [cols, rows] of [
			[101, 25],
			[117, 33],
			[99, 77],
			[263, 61],
		] as const) {
			const { w, h } = officeGeometry(cols, rows)
			expect(w % 2).toBe(0)
			expect(h % 2).toBe(0)
		}
		expect(officeGeometry(101, 25)).toEqual({ scale: 1, w: 100, h: 50 })
	})

	test("the canvas never needs more cells than the window has", () => {
		for (const [cols, rows] of [
			[88, 22],
			[176, 44],
			[263, 61],
			[300, 100],
		] as const) {
			const { scale, w, h } = officeGeometry(cols, rows)
			expect(w * scale).toBeLessThanOrEqual(cols)
			expect(Math.ceil((h * scale) / 2)).toBeLessThanOrEqual(rows)
		}
	})

	test("a window too small for the room still gets a scale of 1", () => {
		expect(officeGeometry(10, 4).scale).toBe(1)
		expect(officeGeometry(1, 1)).toEqual({ scale: 1, w: 0, h: 2 })
	})
})

describe("dissolveShows", () => {
	const cells = (reveal: number) => {
		let shown = 0
		for (let cy = 0; cy < 4; cy++) {
			for (let cx = 0; cx < 4; cx++) if (dissolveShows(reveal, cx, cy)) shown++
		}
		return shown
	}

	test("nothing shows at 0 and everything at 1", () => {
		expect(cells(0)).toBe(0)
		expect(cells(1)).toBe(16)
		expect(dissolveShows(1, 123, 45)).toBe(true)
		expect(dissolveShows(0, 123, 45)).toBe(false)
	})

	test("the first cell appears just after 1/17, then one more per 1/17, half of them at one half", () => {
		expect(cells(1 / 17)).toBe(0)
		expect(cells(1 / 17 + 0.001)).toBe(1)
		expect(cells(2 / 17 + 0.001)).toBe(2)
		expect(cells(0.5)).toBe(8)
	})

	test("a cell that is shown stays shown as the reveal grows", () => {
		for (let cy = 0; cy < 4; cy++) {
			for (let cx = 0; cx < 4; cx++) {
				let seen = false
				for (let t = 0; t <= 1; t += 0.01) {
					const shown = dissolveShows(t, cx, cy)
					if (seen) expect(shown).toBe(true)
					seen = seen || shown
				}
				expect(seen).toBe(true)
			}
		}
	})

	test("the pattern repeats every 4 cells in both directions", () => {
		for (const t of [0.2, 0.5, 0.8]) {
			for (let cy = 0; cy < 8; cy++) {
				for (let cx = 0; cx < 8; cx++) {
					expect(dissolveShows(t, cx, cy)).toBe(dissolveShows(t, cx + 4, cy + 8))
				}
			}
		}
	})
})

describe("cellToPixel", () => {
	test("at scale 1 a cell is one pixel wide and two tall, read at its lower half", () => {
		expect(cellToPixel(0, 0, 1)).toEqual({ px: 0, py: 1 })
		expect(cellToPixel(3, 5, 1)).toEqual({ px: 3, py: 11 })
	})

	test("a larger scale folds several device pixels into one", () => {
		expect(cellToPixel(3, 5, 2)).toEqual({ px: 1, py: 5 })
		expect(cellToPixel(5, 0, 3)).toEqual({ px: 1, py: 0 })
	})

	test("cells outside the canvas land outside it", () => {
		expect(cellToPixel(-1, -1, 1)).toEqual({ px: -1, py: -1 })
		expect(cellToPixel(-1, -1, 2)).toEqual({ px: -1, py: -1 })
		expect(cellToPixel(200, 60, 1).px).toBe(200)
		expect(cellToPixel(200, 60, 1).py).toBe(121)
	})
})
