import { parseHex } from "../core/colors"
import { SELECT_BORDER_COLOR } from "../core/config"

function toHex(r: number, g: number, b: number): string {
	const h = (n: number) =>
		Math.max(0, Math.min(255, Math.round(n)))
			.toString(16)
			.padStart(2, "0")
	return `#${h(r)}${h(g)}${h(b)}`
}

/** Linear blend from `a` to `b`; `t` 0 = all `a`, 1 = all `b`. */
export function mixHex(a: string, b: string, t: number): string {
	const ca = parseHex(a)
	const cb = parseHex(b)
	if (!ca || !cb) return a
	const k = Math.max(0, Math.min(1, t))
	return toHex(ca.r + (cb.r - ca.r) * k, ca.g + (cb.g - ca.g) * k, ca.b + (cb.b - ca.b) * k)
}

/** The one UI accent: lavender, overridable via ORDO_SELECT_COLOR. The only ink that isn't neutral or a pane color. */
export const ACCENT = SELECT_BORDER_COLOR

/** Brighter accent for momentary emphasis (flashes, the light sweeps). */
export const ACCENT_BRIGHT = mixHex(ACCENT, "#ffffff", 0.45)

/** Terminal background: near-black, neutral. */
export const BG = "#0a0a0a"

/** Flat panel fill (sidebar, cards), one step above the background. */
export const SURFACE = "#171717"

/** Selected / raised fill and scrollbar tracks. */
export const SURFACE_HI = "#262626"

/** Primary ink. */
export const FG = "#fafafa"

/** Secondary ink. */
export const FG_MUTED = "#a1a1a1"

/** Tertiary ink: timestamps, ids, hints. */
export const FG_DIM = "#6b6b6b"

/** Warnings. */
export const WARN = "#fbbf24"

/** Errors and destructive actions. */
export const DANGER = "#f87171"
