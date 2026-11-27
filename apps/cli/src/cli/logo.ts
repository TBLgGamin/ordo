import { mixInt, type PixelCanvas } from "./pixels"

// The "Orbit o" brand geometry (brand kit: ordo-symbol-dark.svg / ordo-wordmark-dark.svg),
// evaluated as point-in-shape tests and supersampled 4×4 per pixel.

export type LogoKind = "symbol" | "wordmark"

/** Per-pixel coverage 0..1: `ink` is the ring / letters, `pane` the pane squares. */
export interface LogoRaster {
	w: number
	h: number
	ink: Float32Array
	pane: Float32Array
}

const SUPER = 4

// Symbol, 256 grid.
const RING_CX = 128
const RING_CY = 128
const RING_OUTER = 100
const RING_INNER = 57.8
const NOTCH_X = 150
const NOTCH_Y = 106
const PANE_X0 = 160.5
const PANE_X1 = 207.5
const PANE_Y0 = 48.5
const PANE_Y1 = 95.5
const PANE_R = 7
const SYMBOL_BOX = { x0: 28, y0: 28, size: 200 }

// Wordmark, 474×180 viewBox.
const WM_W = 474
const WM_H = 180
const LETTER_OUTER = 60
const LETTER_INNER = 34.2
const O_SCALE = 0.6
const O_TRANSLATES: readonly [number, number][] = [
	[-16.8, 43.2],
	[337.2, 43.2],
]

function annulus(x: number, y: number, cx: number, cy: number, outer: number, inner: number) {
	const d2 = (x - cx) ** 2 + (y - cy) ** 2
	return d2 <= outer * outer && d2 >= inner * inner
}

function symbolRing(x: number, y: number): boolean {
	if (x > NOTCH_X && y < NOTCH_Y) return false
	return annulus(x, y, RING_CX, RING_CY, RING_OUTER, RING_INNER)
}

function symbolPane(x: number, y: number): boolean {
	if (x < PANE_X0 || x > PANE_X1 || y < PANE_Y0 || y > PANE_Y1) return false
	const cx = Math.max(PANE_X0 + PANE_R, Math.min(PANE_X1 - PANE_R, x))
	const cy = Math.max(PANE_Y0 + PANE_R, Math.min(PANE_Y1 - PANE_R, y))
	return (x - cx) ** 2 + (y - cy) ** 2 <= PANE_R * PANE_R
}

function letterR(x: number, y: number): boolean {
	if (x >= 134 && x <= 159.8 && y >= 120 && y <= 180) return true
	return y <= 120 && x <= 212 && annulus(x, y, 194, 120, LETTER_OUTER, LETTER_INNER)
}

function letterD(x: number, y: number): boolean {
	if (x >= 314.2 && x <= 340 && y >= 0 && y <= 180) return true
	return annulus(x, y, 280, 120, LETTER_OUTER, LETTER_INNER)
}

/** Maps a wordmark point into each `o`'s local symbol space and tests it. */
function wordmarkO(x: number, y: number, test: (sx: number, sy: number) => boolean): boolean {
	for (const [tx, ty] of O_TRANSLATES) {
		if (test((x - tx) / O_SCALE, (y - ty) / O_SCALE)) return true
	}
	return false
}

function wordmarkInk(x: number, y: number): boolean {
	return letterR(x, y) || letterD(x, y) || wordmarkO(x, y, symbolRing)
}

function wordmarkPane(x: number, y: number): boolean {
	return wordmarkO(x, y, symbolPane)
}

export function rasterLogo(kind: LogoKind, w: number, h: number): LogoRaster {
	const width = Math.max(0, Math.floor(w))
	const height = Math.max(0, Math.floor(h))
	const ink = new Float32Array(width * height)
	const pane = new Float32Array(width * height)
	const isSymbol = kind === "symbol"
	const inkAt = isSymbol ? symbolRing : wordmarkInk
	const paneAt = isSymbol ? symbolPane : wordmarkPane
	const spanX = isSymbol ? SYMBOL_BOX.size : WM_W
	const spanY = isSymbol ? SYMBOL_BOX.size : WM_H
	const originX = isSymbol ? SYMBOL_BOX.x0 : 0
	const originY = isSymbol ? SYMBOL_BOX.y0 : 0
	const total = SUPER * SUPER
	for (let py = 0; py < height; py++) {
		for (let px = 0; px < width; px++) {
			let inkHits = 0
			let paneHits = 0
			for (let sy = 0; sy < SUPER; sy++) {
				const y = originY + ((py + (sy + 0.5) / SUPER) / height) * spanY
				for (let sx = 0; sx < SUPER; sx++) {
					const x = originX + ((px + (sx + 0.5) / SUPER) / width) * spanX
					if (inkAt(x, y)) inkHits++
					if (paneAt(x, y)) paneHits++
				}
			}
			ink[py * width + px] = inkHits / total
			pane[py * width + px] = paneHits / total
		}
	}
	return { w: width, h: height, ink, pane }
}

/** Terminal columns a wordmark needs for `rows` terminal rows (half-block pixels are square). */
export function wordmarkCols(rows: number): number {
	return Math.round((rows * 2 * WM_W) / WM_H)
}

/**
 * Paint the raster at pixel (x, y). `reveal` (0–1) shows that fraction of rows from the bottom
 * up (hidden rows are painted `bg`); `sweep` mixes the ink toward `glow` in a soft band centered
 * on that pixel column, for the light pass on launch and big session actions.
 */
export function drawLogo(
	c: PixelCanvas,
	r: LogoRaster,
	x: number,
	y: number,
	colors: { bg: number; ink: number; pane: number; glow: number },
	opts: { reveal?: number; sweep?: number | null } = {},
): void {
	const reveal = Math.max(0, Math.min(1, opts.reveal ?? 1))
	const sweep = opts.sweep ?? null
	const shown = Math.round(reveal * r.h)
	for (let py = 0; py < r.h; py++) {
		const cy = y + py
		if (cy < 0 || cy >= c.h) continue
		const visible = py >= r.h - shown
		for (let px = 0; px < r.w; px++) {
			const cx = x + px
			if (cx < 0 || cx >= c.w) continue
			let color = colors.bg
			if (visible) {
				const i = py * r.w + px
				let inkColor = colors.ink
				if (sweep !== null) {
					const glow = Math.max(0, 1 - (Math.abs(px - sweep) / 4) ** 2)
					inkColor = mixInt(colors.ink, colors.glow, glow)
				}
				color = mixInt(colors.bg, inkColor, r.ink[i] ?? 0)
				color = mixInt(color, colors.pane, r.pane[i] ?? 0)
			}
			c.px[cy * c.w + cx] = color
		}
	}
}
