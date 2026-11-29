import { describe, expect, test } from "bun:test"
import { TERMINAL_MIN_W } from "../src/core/config"
import { placementFlags } from "../src/platform/win32/windows"

// WinUser.h values.
const SWP_NOZORDER = 0x0004
const SWP_NOACTIVATE = 0x0010
const SWP_NOSENDCHANGING = 0x0400
const SWP_ASYNCWINDOWPOS = 0x4000

describe("placementFlags", () => {
	test("a request at or above the terminal's minimum width is an ordinary placement", () => {
		expect(placementFlags({ w: TERMINAL_MIN_W })).toBe(SWP_NOZORDER | SWP_NOACTIVATE)
		expect(placementFlags({ w: TERMINAL_MIN_W + 700 })).toBe(SWP_NOZORDER | SWP_NOACTIVATE)
	})

	test("a request below it skips WT's own clamp so the width sticks", () => {
		expect(placementFlags({ w: TERMINAL_MIN_W - 1 })).toBe(
			SWP_NOZORDER | SWP_NOACTIVATE | SWP_NOSENDCHANGING,
		)
	})

	test("rounds the width the way the placement itself does", () => {
		expect(placementFlags({ w: TERMINAL_MIN_W - 0.4 }) & SWP_NOSENDCHANGING).toBe(0)
		expect(placementFlags({ w: TERMINAL_MIN_W - 0.6 }) & SWP_NOSENDCHANGING).toBe(
			SWP_NOSENDCHANGING,
		)
	})

	test("keeps the caller's extra flags", () => {
		expect(placementFlags({ w: TERMINAL_MIN_W - 50 }, SWP_ASYNCWINDOWPOS)).toBe(
			SWP_NOZORDER | SWP_NOACTIVATE | SWP_ASYNCWINDOWPOS | SWP_NOSENDCHANGING,
		)
		expect(placementFlags({ w: TERMINAL_MIN_W }, SWP_ASYNCWINDOWPOS)).toBe(
			SWP_NOZORDER | SWP_NOACTIVATE | SWP_ASYNCWINDOWPOS,
		)
	})
})
