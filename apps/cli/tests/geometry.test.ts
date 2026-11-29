import { describe, expect, test } from "bun:test"
import {
	clampToWork,
	type FitOpts,
	fitCenter,
	slotRects,
	type ZoneLoad,
	zoneRect,
} from "../src/app/geometry"
import type { Rect } from "../src/platform/types"

const work: Rect = { x: 0, y: 0, w: 1600, h: 1200 }
const center: Rect = { x: 400, y: 300, w: 800, h: 600 }

describe("zoneRect", () => {
	test("right column runs full height beside the center", () => {
		expect(zoneRect("right", center, work)).toEqual({ x: 1200, y: 0, w: 400, h: 1200 })
	})

	test("left column runs full height to the center's left", () => {
		expect(zoneRect("left", center, work)).toEqual({ x: 0, y: 0, w: 400, h: 1200 })
	})

	test("up strip spans the center width in the gap above it", () => {
		expect(zoneRect("up", center, work)).toEqual({ x: 400, y: 0, w: 800, h: 300 })
	})

	test("down strip spans the center width in the gap below it", () => {
		expect(zoneRect("down", center, work)).toEqual({ x: 400, y: 900, w: 800, h: 300 })
	})

	test("zones don't overlap the center on any side", () => {
		for (const dir of ["left", "right", "up", "down"] as const) {
			const z = zoneRect(dir, center, work)
			const overlapsX = z.x < center.x + center.w && z.x + z.w > center.x
			const overlapsY = z.y < center.y + center.h && z.y + z.h > center.y
			expect(overlapsX && overlapsY).toBe(false)
		}
	})
})

describe("slotRects", () => {
	test("no slots for n = 0", () => {
		expect(slotRects("right", 0, center, work, 10)).toEqual([])
	})

	test("a single slot fills its zone minus the gap on every side", () => {
		expect(slotRects("right", 1, center, work, 10)).toEqual([{ x: 1210, y: 10, w: 380, h: 1180 }])
	})

	test("splits the zone height evenly, stacking vertically", () => {
		const rects = slotRects("right", 2, center, work, 10)
		expect(rects).toHaveLength(2)
		expect(rects[0]).toEqual({ x: 1210, y: 10, w: 380, h: 580 })
		expect(rects[1]).toEqual({ x: 1210, y: 610, w: 380, h: 580 })
		// Same width, stacked (second starts below the first, no overlap).
		expect(rects[0]?.w).toBe(rects[1]?.w ?? -1)
		expect((rects[0]?.y ?? 0) + (rects[0]?.h ?? 0)).toBeLessThanOrEqual(rects[1]?.y ?? 0)
	})

	test("many slots stay non-negative and on-screen (overflow clamps)", () => {
		const rects = slotRects("right", 20, center, work, 10)
		expect(rects).toHaveLength(20)
		for (const r of rects) {
			expect(r.w).toBeGreaterThanOrEqual(0)
			expect(r.h).toBeGreaterThanOrEqual(0)
			expect(r.x).toBeGreaterThanOrEqual(work.x)
			expect(r.y).toBeGreaterThanOrEqual(work.y)
			expect(r.x + r.w).toBeLessThanOrEqual(work.x + work.w)
			expect(r.y + r.h).toBeLessThanOrEqual(work.y + work.h)
		}
	})

	const oddWork: Rect = { x: 0, y: 0, w: 1600, h: 1001 }
	const oddCenter: Rect = { x: 400, y: 200, w: 800, h: 600 }
	const gap = 10

	test("every slot field is an integer even on an odd-height zone", () => {
		for (const n of [2, 3, 7]) {
			for (const r of slotRects("right", n, oddCenter, oddWork, gap)) {
				expect(Number.isInteger(r.x)).toBe(true)
				expect(Number.isInteger(r.y)).toBe(true)
				expect(Number.isInteger(r.w)).toBe(true)
				expect(Number.isInteger(r.h)).toBe(true)
			}
		}
	})

	test("adjacent stacked slots share an exact 2*gap seam (no shimmer)", () => {
		for (const n of [2, 3, 7]) {
			const rects = slotRects("right", n, oddCenter, oddWork, gap)
			for (let i = 0; i + 1 < rects.length; i++) {
				const seam = (rects[i + 1]?.y ?? 0) - ((rects[i]?.y ?? 0) + (rects[i]?.h ?? 0))
				expect(seam).toBe(2 * gap)
			}
		}
	})

	test("slot heights differ by at most 1px", () => {
		for (const n of [3, 7]) {
			const heights = slotRects("right", n, oddCenter, oddWork, gap).map((r) => r.h)
			expect(Math.max(...heights) - Math.min(...heights)).toBeLessThanOrEqual(1)
		}
	})

	test("tiles into a bounds sub-rect stay within those bounds (folded session)", () => {
		// Fold the session into the left half; tile against `bounds`, clamp to `work`.
		const bounds: Rect = { x: 0, y: 0, w: 800, h: 1200 }
		const foldedCenter: Rect = { x: 0, y: 300, w: 480, h: 600 }
		const rects = slotRects("right", 3, foldedCenter, bounds, 10, work)
		expect(rects).toHaveLength(3)
		for (const r of rects) {
			expect(r.x).toBeGreaterThanOrEqual(bounds.x)
			expect(r.x + r.w).toBeLessThanOrEqual(bounds.x + bounds.w)
			expect(r.y).toBeGreaterThanOrEqual(bounds.y)
			expect(r.y + r.h).toBeLessThanOrEqual(bounds.y + bounds.h)
		}
	})
})

describe("clampToWork", () => {
	test("pulls an off-top-left rect back on-screen", () => {
		expect(clampToWork({ x: -50, y: -50, w: 200, h: 100 }, work)).toEqual({
			x: 0,
			y: 0,
			w: 200,
			h: 100,
		})
	})

	test("pulls an off-right rect back inside the work area", () => {
		expect(clampToWork({ x: 1500, y: 0, w: 200, h: 100 }, work)).toEqual({
			x: 1400,
			y: 0,
			w: 200,
			h: 100,
		})
	})

	test("shrinks a rect larger than the work area to fit", () => {
		expect(clampToWork({ x: 0, y: 0, w: 2000, h: 100 }, work)).toEqual({
			x: 0,
			y: 0,
			w: 1600,
			h: 100,
		})
	})

	test("leaves an already-contained rect unchanged", () => {
		const r: Rect = { x: 100, y: 200, w: 300, h: 400 }
		expect(clampToWork(r, work)).toEqual(r)
	})
})

describe("fitCenter", () => {
	// A real screen (2048x1104 work area) with Windows Terminal's limits: it won't go
	// below ~478x101, so a window is never asked for less than 480x104.
	const screen: Rect = { x: 0, y: 0, w: 2048, h: 1104 }
	const o: FitOpts = { minW: 480, minH: 104, gap: 2 }
	const none: ZoneLoad = { left: 0, right: 0, up: 0, down: 0 }
	const all: ZoneLoad = { left: 1, right: 1, up: 1, down: 1 }

	test("leaves a center that already leaves every populated zone room untouched", () => {
		const c: Rect = { x: 533, y: 276, w: 983, h: 552 }
		expect(fitCenter(c, screen, all, o)).toEqual(c)
	})

	test("empty zones never constrain the center", () => {
		const maximized: Rect = { x: 0, y: 0, w: 2048, h: 1104 }
		expect(fitCenter(maximized, screen, none, o)).toEqual(maximized)
		// An OS-snapped window overhangs the work area by its invisible resize frame.
		const snapped: Rect = { x: -7, y: 0, w: 1038, h: 1111 }
		expect(fitCenter(snapped, screen, none, o)).toEqual(snapped)
	})

	test("widening over a populated left column stops at the smallest window plus gaps", () => {
		// Dragging the left edge to x=300 would leave the left tile 296px wide, which
		// Windows Terminal refuses; the edge stops where a 480px tile still fits.
		const dragged: Rect = { x: 300, y: 276, w: 1216, h: 552 }
		expect(fitCenter(dragged, screen, { ...none, left: 1 }, o)).toEqual({
			x: 484,
			y: 276,
			w: 1032,
			h: 552,
		})
	})

	test("widening over a populated right column stops at the smallest window plus gaps", () => {
		const dragged: Rect = { x: 300, y: 276, w: 1498, h: 552 }
		const fitted = fitCenter(dragged, screen, { ...none, right: 1 }, o)
		expect(fitted).toEqual({ x: 300, y: 276, w: 1264, h: 552 })
		expect(fitted.x + fitted.w).toBe(screen.w - 484)
	})

	test("a top or bottom strip needs one window height per satellite it holds", () => {
		const dragged: Rect = { x: 500, y: 40, w: 900, h: 900 }
		// Two stacked windows above the center need 2 * (104 + 2 * 2).
		expect(fitCenter(dragged, screen, { ...none, up: 2 }, o)).toEqual({
			x: 500,
			y: 216,
			w: 900,
			h: 724,
		})
		// Three below it need 3 * 108 above the bottom edge.
		const fitted = fitCenter(dragged, screen, { ...none, down: 3 }, o)
		expect(fitted.y + fitted.h).toBe(screen.h - 324)
		expect(fitted.y).toBe(40)
	})

	test("only the intruding edge moves", () => {
		// The left edge sits well clear of the column; only the right edge pushes into it.
		const c: Rect = { x: 700, y: 276, w: 1200, h: 552 }
		const fitted = fitCenter(c, screen, all, o)
		expect(fitted.x).toBe(c.x)
		expect(fitted.x + fitted.w).toBe(screen.w - 484)
		expect(fitted.y).toBe(c.y)
		expect(fitted.h).toBe(c.h)
	})

	test("the layout from the bug report: a 1323px center squeezes both side columns", () => {
		// 418px left / 307px right zones can't hold a window Windows Terminal will shrink
		// to, so the left tile sat at its old size over the center and the right one hung
		// 160px off the screen. The center gives way instead.
		const c: Rect = { x: 418, y: 178, w: 1323, h: 782 }
		expect(fitCenter(c, screen, all, o)).toEqual({ x: 484, y: 178, w: 1080, h: 782 })
	})

	test("never shrinks the center below the terminal's own minimum", () => {
		const c: Rect = { x: 1100, y: 300, w: 900, h: 500 }
		const fitted = fitCenter(c, screen, { ...none, right: 1 }, o)
		expect(fitted.w).toBe(o.minW)
		expect(fitted.x + fitted.w).toBe(screen.w - 484)
	})

	test("a populated strip keeps the center at least one tile (plus gaps) wide", () => {
		// The strip is exactly as wide as the center, so a 480px center would hand its
		// tile 476px, below the minimum.
		const narrow: Rect = { x: 800, y: 300, w: 480, h: 400 }
		expect(fitCenter(narrow, screen, { ...none, up: 1 }, o)).toEqual({
			x: 800,
			y: 300,
			w: 484,
			h: 400,
		})
		// Side columns alone don't care how wide the center is.
		expect(fitCenter(narrow, screen, { ...none, left: 1, right: 1 }, o)).toEqual(narrow)
	})

	test("tiles forced below the terminal's minimum never drag the center under it", () => {
		// ORDO_MIN_W=390 against a 478px terminal: a column may shrink to 390 plus its
		// gaps, but the center is a normal terminal window and keeps its own minimum.
		const narrow: FitOpts = { minW: 390, minH: 104, centerMinW: 478, gap: 2 }
		const dragged: Rect = { x: 1500, y: 300, w: 500, h: 400 }
		const fitted = fitCenter(dragged, screen, { ...none, right: 1 }, narrow)
		expect(fitted.x + fitted.w).toBe(screen.w - 394)
		expect(fitted.w).toBe(478)
		expect(slotRects("right", 1, fitted, screen, narrow.gap)[0]?.w).toBe(390)
		// A populated strip needs a center of max(478, 390 + 2 * 2) = 478.
		const stripped = fitCenter(
			{ x: 800, y: 300, w: 450, h: 400 },
			screen,
			{ ...none, up: 1 },
			narrow,
		)
		expect(stripped.w).toBe(478)
	})

	test("leaves the center alone when no arrangement can honor every zone", () => {
		// 480 + 2 * 484 = 1448 > 1366: there is no room for both columns at all.
		const laptop: Rect = { x: 0, y: 0, w: 1366, h: 700 }
		const c: Rect = { x: 400, y: 200, w: 566, h: 300 }
		expect(fitCenter(c, laptop, all, o)).toEqual(c)
		// The same on the vertical axis: up/down strips of 3 windows each need 648px.
		const short: Rect = { x: 0, y: 0, w: 2048, h: 700 }
		expect(fitCenter(c, short, { ...none, up: 3, down: 3 }, o)).toEqual(c)
	})

	test("does nothing without a usable work area", () => {
		const c: Rect = { x: 10, y: 10, w: 500, h: 300 }
		expect(fitCenter(c, { x: 0, y: 0, w: 0, h: 0 }, all, o)).toEqual(c)
	})

	test("is idempotent", () => {
		for (const c of [
			{ x: 300, y: 40, w: 1498, h: 900 },
			{ x: 418, y: 178, w: 1323, h: 782 },
			{ x: 1100, y: 300, w: 900, h: 500 },
		]) {
			const once = fitCenter(c, screen, all, o)
			expect(fitCenter(once, screen, all, o)).toEqual(once)
		}
	})

	test("every populated zone ends up with windows the terminal accepts, clear of the center", () => {
		const loads: ZoneLoad[] = [
			all,
			{ left: 1, right: 0, up: 0, down: 0 },
			{ left: 0, right: 2, up: 3, down: 1 },
			{ left: 3, right: 3, up: 2, down: 2 },
		]
		for (const load of loads) {
			for (let x = 0; x <= 1500; x += 137) {
				for (let w = 480; x + w <= screen.w; w += 211) {
					for (let y = 0; y <= 700; y += 113) {
						for (let h = 104; y + h <= screen.h; h += 149) {
							const fitted = fitCenter({ x, y, w, h }, screen, load, o)
							for (const dir of ["left", "right", "up", "down"] as const) {
								const n = load[dir]
								if (n === 0) continue
								for (const r of slotRects(dir, n, fitted, screen, o.gap)) {
									expect(r.w).toBeGreaterThanOrEqual(o.minW)
									expect(r.h).toBeGreaterThanOrEqual(o.minH)
									const overlapsX = r.x < fitted.x + fitted.w && r.x + r.w > fitted.x
									const overlapsY = r.y < fitted.y + fitted.h && r.y + r.h > fitted.y
									expect(overlapsX && overlapsY).toBe(false)
									expect(r.x).toBeGreaterThanOrEqual(screen.x)
									expect(r.x + r.w).toBeLessThanOrEqual(screen.x + screen.w)
								}
							}
						}
					}
				}
			}
		}
	})
})
