import { describe, expect, test } from "bun:test"
import {
	ACCENT,
	ACCENT_BRIGHT,
	BG,
	DANGER,
	FG,
	FG_DIM,
	FG_MUTED,
	mixHex,
	SURFACE,
	SURFACE_HI,
	WARN,
} from "../src/cli/theme"

describe("mixHex", () => {
	test("endpoints return the pure colors", () => {
		expect(mixHex("#000000", "#ffffff", 0)).toBe("#000000")
		expect(mixHex("#000000", "#ffffff", 1)).toBe("#ffffff")
	})

	test("midpoint blends channels", () => {
		expect(mixHex("#000000", "#ffffff", 0.5)).toBe("#808080")
	})

	test("t is clamped to [0, 1]", () => {
		expect(mixHex("#102030", "#ffffff", -1)).toBe("#102030")
		expect(mixHex("#102030", "#ffffff", 2)).toBe("#ffffff")
	})

	test("malformed hex falls back to the first color", () => {
		expect(mixHex("nope", "#ffffff", 0.5)).toBe("nope")
	})
})

describe("tokens", () => {
	const lum = (hex: string) =>
		Number.parseInt(hex.slice(1, 3), 16) +
		Number.parseInt(hex.slice(3, 5), 16) +
		Number.parseInt(hex.slice(5, 7), 16)

	test("all are valid six-digit hex colors", () => {
		for (const c of [
			ACCENT,
			ACCENT_BRIGHT,
			BG,
			SURFACE,
			SURFACE_HI,
			FG,
			FG_MUTED,
			FG_DIM,
			WARN,
			DANGER,
		]) {
			expect(c).toMatch(/^#[0-9a-fA-F]{6}$/)
		}
	})

	test("surfaces step up from the background", () => {
		expect(lum(BG)).toBeLessThan(lum(SURFACE))
		expect(lum(SURFACE)).toBeLessThan(lum(SURFACE_HI))
	})

	test("inks step up from dim to primary", () => {
		expect(lum(FG_DIM)).toBeLessThan(lum(FG_MUTED))
		expect(lum(FG_MUTED)).toBeLessThan(lum(FG))
	})

	test("the bright accent is lighter than the accent", () => {
		expect(lum(ACCENT_BRIGHT)).toBeGreaterThan(lum(ACCENT))
	})
})
