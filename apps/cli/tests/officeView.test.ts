import { describe, expect, test } from "bun:test"
import { type LibraryEntry, STATION_LIBRARY, stationDetail } from "../src/cli/office/stations"
import {
	cellToPixel,
	dissolveShows,
	officeGeometry,
	pickerGeometry,
	pickerRow,
	pickerWindow,
} from "../src/cli/office/view"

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

describe("pickerGeometry", () => {
	test("the card is centred and no wider than 84 columns, clear of the side columns' tiles", () => {
		// at scale 1 the tiles and their labels take 12 columns at each wall, plus a gap
		const wide = pickerGeometry(120, 30, 1, 16)
		expect(wide).toMatchObject({ width: 84, left: 18 })
		expect(wide.left).toBeGreaterThanOrEqual(13)
		expect(wide.left + wide.width).toBeLessThanOrEqual(120 - 13)
		// a larger scale makes the tiles' strip wider in cells
		expect(pickerGeometry(176, 44, 2, 16)).toMatchObject({ width: 84, left: 46 })
		// a window with less room than the card wants gives up the margins first, then the width
		expect(pickerGeometry(60, 30, 1, 16)).toMatchObject({ width: 40, left: 10 })
		expect(pickerGeometry(30, 30, 1, 16)).toMatchObject({ width: 30, left: 0 })
	})

	test("the card starts under the wall and holds as many stations as it has height for", () => {
		// 6 rows of wall at scale 1, one more for air; title, footer and padding take four rows
		expect(pickerGeometry(120, 30, 1, 16)).toMatchObject({ top: 7, height: 20, rows: 16 })
		expect(pickerGeometry(120, 20, 1, 16)).toMatchObject({ top: 7, height: 13, rows: 9 })
		// the wall is twice as tall in cells at scale 2
		expect(pickerGeometry(176, 60, 2, 16)).toMatchObject({ top: 13, height: 20, rows: 16 })
		// a short list makes a short card
		expect(pickerGeometry(120, 30, 1, 3)).toMatchObject({ top: 7, height: 7, rows: 3 })
	})

	test("a short window gives up the view of the wall to keep a usable card", () => {
		expect(pickerGeometry(120, 12, 1, 16)).toMatchObject({ top: 3, height: 9, rows: 5 })
		// and a tiny one still lists a station
		expect(pickerGeometry(120, 5, 1, 16)).toMatchObject({ top: 0, height: 5, rows: 1 })
		const none = pickerGeometry(0, 0, 1, 16)
		expect(none.rows).toBeGreaterThanOrEqual(1)
		expect(none.width).toBe(0)
	})

	test("the card always fits inside the stage", () => {
		for (const [cols, rows, scale] of [
			[88, 22, 1],
			[120, 30, 1],
			[176, 44, 2],
			[300, 100, 3],
			[50, 14, 1],
		] as const) {
			for (const count of [1, 5, 16, 40]) {
				const g = pickerGeometry(cols, rows, scale, count)
				expect(g.left).toBeGreaterThanOrEqual(0)
				expect(g.left + g.width).toBeLessThanOrEqual(cols)
				expect(g.top).toBeGreaterThanOrEqual(0)
				expect(g.top + g.height).toBeLessThanOrEqual(rows)
				expect(g.rows).toBeLessThanOrEqual(count)
			}
		}
	})
})

describe("pickerWindow", () => {
	test("leaves the window alone while the cursor is inside it", () => {
		for (const cursor of [2, 3, 4, 5, 6]) expect(pickerWindow(2, cursor, 5, 20)).toBe(2)
	})

	test("slides the least that brings the cursor back in", () => {
		expect(pickerWindow(5, 3, 5, 20)).toBe(3)
		expect(pickerWindow(0, 5, 5, 20)).toBe(1)
		expect(pickerWindow(0, 7, 5, 20)).toBe(3)
		// wrapping from the last station to the first (and back) shows the end it lands on
		expect(pickerWindow(15, 0, 5, 20)).toBe(0)
		expect(pickerWindow(0, 19, 5, 20)).toBe(15)
	})

	test("never shows past the end of the list or before its start", () => {
		expect(pickerWindow(18, 19, 5, 20)).toBe(15)
		expect(pickerWindow(-3, 0, 5, 20)).toBe(0)
		expect(pickerWindow(7, 2, 10, 4)).toBe(0)
		expect(pickerWindow(0, 0, 10, 0)).toBe(0)
	})

	test("whatever the cursor does, it ends up inside the window", () => {
		let top = 0
		for (const cursor of [0, 4, 9, 15, 19, 3, 0, 19, 10, 11, 12]) {
			top = pickerWindow(top, cursor, 6, 20)
			expect(cursor).toBeGreaterThanOrEqual(top)
			expect(cursor).toBeLessThan(top + 6)
		}
	})
})

describe("pickerRow", () => {
	const tests = STATION_LIBRARY.find((s) => s.id === "tests")
	const entry = (over: Partial<LibraryEntry> = {}): LibraryEntry => {
		if (!tests) throw new Error("no tests station")
		return { station: tests, enabled: true, custom: false, ...over }
	}
	const widths = { label: 8, icon: 9 }

	test("shows a check, the label, the icon and the first line of the prompt in aligned columns", () => {
		const row = pickerRow(entry(), true, widths, 200)
		expect(row).toEqual({
			mark: "[x]",
			label: "tests   ",
			icon: "tests    ",
			detail: tests ? stationDetail(tests) : "",
			crowded: false,
		})
		expect(pickerRow(entry({ enabled: false }), true, widths, 200).mark).toBe("[ ]")
	})

	test("cuts what does not fit with an ellipsis, to the width of the card", () => {
		// 3 + 1 + 8 + 1 + 9 + 1 columns of fixed text leave 47 for the prompt
		const row = pickerRow(entry(), true, widths, 70)
		expect(row.detail).toHaveLength(47)
		expect(row.detail.endsWith("…")).toBe(true)
		const full = tests ? stationDetail(tests) : ""
		expect(full.startsWith(row.detail.slice(0, -1))).toBe(true)
		// a card too narrow for any detail shows none
		expect(pickerRow(entry(), true, widths, 20).detail).toBe("")
		expect(pickerRow(entry(), true, widths, 23).detail).toBe("")
		expect(pickerRow(entry(), true, widths, 24).detail).toBe("…")
	})

	test("a station that is on but has no slot in the room says so", () => {
		const crowded = pickerRow(entry(), false, widths, 200)
		expect(crowded.crowded).toBe(true)
		expect(crowded.detail).toMatch(/^no room/)
		// a station that is off needs no slot, and one with a slot is not crowded
		const off = pickerRow(entry({ enabled: false }), false, widths, 200)
		expect(off.crowded).toBe(false)
		expect(off.detail).toBe(tests ? stationDetail(tests) : "")
		expect(pickerRow(entry(), true, widths, 200).crowded).toBe(false)
	})

	test("stations without a prompt say what their action does", () => {
		const door = STATION_LIBRARY.find((s) => s.id === "door")
		if (!door) throw new Error("no door")
		const row = pickerRow({ station: door, enabled: true, custom: false }, true, widths, 200)
		expect(row.label).toBe("dismiss ")
		expect(row.icon).toBe("door     ")
		expect(row.detail).toBe(stationDetail(door))
	})

	test("long labels and icon names are padded to the column, never cut", () => {
		const row = pickerRow(entry(), true, { label: 12, icon: 9 }, 200)
		expect(row.label).toBe("tests       ")
		expect(row.label).toHaveLength(12)
	})
})
