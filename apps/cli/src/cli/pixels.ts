import { type OptimizedBuffer, RGBA } from "@opentui/core"

/** A logical-pixel canvas; each entry is 0xRRGGBB, row-major. */
export interface PixelCanvas {
	w: number
	h: number
	px: Uint32Array
}

export function createCanvas(w: number, h: number, fill: number): PixelCanvas {
	const px = new Uint32Array(Math.max(0, w) * Math.max(0, h))
	px.fill(fill)
	return { w: Math.max(0, w), h: Math.max(0, h), px }
}

/** `#rrggbb` → 0xRRGGBB; malformed input → 0. */
export function hexToInt(hex: string): number {
	const m = /^#?([0-9a-fA-F]{6})$/.exec(hex)
	return m?.[1] ? Number.parseInt(m[1], 16) : 0
}

/** Linear blend from `a` to `b` per channel; `t` is clamped to [0, 1]. */
export function mixInt(a: number, b: number, t: number): number {
	const k = Math.max(0, Math.min(1, t))
	const ch = (shift: number) => {
		const x = (a >> shift) & 0xff
		const y = (b >> shift) & 0xff
		return Math.round(x + (y - x) * k)
	}
	return (ch(16) << 16) | (ch(8) << 8) | ch(0)
}

export function setPx(c: PixelCanvas, x: number, y: number, color: number): void {
	if (x < 0 || y < 0 || x >= c.w || y >= c.h) return
	c.px[y * c.w + x] = color
}

export function fillRect(
	c: PixelCanvas,
	x: number,
	y: number,
	w: number,
	h: number,
	color: number,
): void {
	const x0 = Math.max(0, x)
	const y0 = Math.max(0, y)
	const x1 = Math.min(c.w, x + w)
	const y1 = Math.min(c.h, y + h)
	for (let yy = y0; yy < y1; yy++) c.px.fill(color, yy * c.w + x0, yy * c.w + x1)
}

/** Blit a palette-indexed sprite; '.' and keys missing from the palette are transparent. */
export function blit(
	c: PixelCanvas,
	rows: readonly string[],
	x: number,
	y: number,
	palette: Record<string, number>,
	flipX = false,
): void {
	for (let r = 0; r < rows.length; r++) {
		const row = rows[r] ?? ""
		const n = row.length
		for (let i = 0; i < n; i++) {
			const key = row[flipX ? n - 1 - i : i]
			if (key === undefined || key === ".") continue
			const color = palette[key]
			if (color !== undefined) setPx(c, x + i, y + r, color)
		}
	}
}

/**
 * One terminal cell per 1×2 device pixels: `[top, bottom]` colours, row-major. `scale` device
 * pixels per canvas pixel; a device row beyond the canvas edge reuses the last canvas row.
 */
export function cellsOf(
	c: PixelCanvas,
	scale: number,
): { cols: number; rows: number; top: Uint32Array; bottom: Uint32Array } {
	const s = Math.max(1, Math.floor(scale))
	const cols = c.w * s
	const rows = Math.ceil((c.h * s) / 2)
	const top = new Uint32Array(cols * rows)
	const bottom = new Uint32Array(cols * rows)
	const sample = (dx: number, dy: number) => {
		const y = Math.min(c.h - 1, Math.floor(dy / s))
		return c.px[y * c.w + Math.floor(dx / s)] ?? 0
	}
	for (let row = 0; row < rows; row++) {
		for (let col = 0; col < cols; col++) {
			const t = sample(col, row * 2)
			top[row * cols + col] = t
			// an odd device height has no bottom pixel on the last row: repeat the top one
			bottom[row * cols + col] = row * 2 + 1 < c.h * s ? sample(col, row * 2 + 1) : t
		}
	}
	return { cols, rows, top, bottom }
}

const rgbaCache = new Map<number, RGBA>()
const RGBA_CACHE_MAX = 4096

function rgba(color: number): RGBA {
	let v = rgbaCache.get(color)
	if (!v) {
		if (rgbaCache.size >= RGBA_CACHE_MAX) rgbaCache.clear()
		v = RGBA.fromInts((color >> 16) & 0xff, (color >> 8) & 0xff, color & 0xff, 255)
		rgbaCache.set(color, v)
	}
	return v
}

/** Write the canvas into an OpenTUI buffer as "▀" cells (fg = top pixel, bg = bottom pixel). */
export function flushHalfBlocks(c: PixelCanvas, buffer: OptimizedBuffer, scale = 1): void {
	const { cols, rows, top, bottom } = cellsOf(c, scale)
	const maxX = Math.min(cols, buffer.width)
	const maxY = Math.min(rows, buffer.height)
	for (let y = 0; y < maxY; y++) {
		for (let x = 0; x < maxX; x++) {
			const i = y * cols + x
			buffer.setCell(x, y, "▀", rgba(top[i] ?? 0), rgba(bottom[i] ?? 0))
		}
	}
}
