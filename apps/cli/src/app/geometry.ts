import type { Direction, Rect } from "../platform"

/** Smallest height a tile is allowed to shrink to before it just clamps. */
export const MIN_SLOT_H = 60

function clampSize(r: Rect): Rect {
	return { x: r.x, y: r.y, w: Math.max(0, r.w), h: Math.max(0, r.h) }
}

/**
 * The outer bounds of a zone (before subdividing among its satellites).
 *
 * `bounds` is the region the session tiles inside — normally the full monitor
 * work area, but a smaller sub-rect when the session is "folded" into a snapped
 * region (see app/snap.ts). The math is identical either way.
 */
export function zoneRect(dir: Direction, center: Rect, bounds: Rect): Rect {
	const c = center
	const w = bounds
	const right = w.x + w.w
	const bottom = w.y + w.h
	switch (dir) {
		// Side columns run the FULL height so vertical stacking stays tall.
		case "right":
			return clampSize({ x: c.x + c.w, y: w.y, w: right - (c.x + c.w), h: w.h })
		case "left":
			return clampSize({ x: w.x, y: w.y, w: c.x - w.x, h: w.h })
		// Top/bottom strips span the center's width, in the gap above/below it.
		case "up":
			return clampSize({ x: c.x, y: w.y, w: c.w, h: c.y - w.y })
		case "down":
			return clampSize({ x: c.x, y: c.y + c.h, w: c.w, h: bottom - (c.y + c.h) })
	}
}

/**
 * Subdivide a zone into `n` evenly-sized slots, applying the gap.
 *
 * Slots divide the zone's HEIGHT (never its width), because WT won't let a
 * window go below ~476px wide while its height minimum (~101px) is far lower.
 * So every tile keeps the zone's full width — they never overlap — and adding
 * one only shortens heights. With full-height side columns, tiles stay ≥¾ of
 * the center height up to ~3 per side. A zone narrower than a tile can be (or a
 * strip too short for its tiles) is the center's doing: see `fitCenter`.
 */
export function slotRects(
	dir: Direction,
	n: number,
	center: Rect,
	bounds: Rect,
	gap: number,
	work: Rect = bounds,
): Rect[] {
	const z = zoneRect(dir, center, bounds)
	if (z.w <= 0 || z.h <= 0) return []
	const g = gap
	const edges: number[] = []
	for (let i = 0; i <= n; i++) edges.push(Math.round(z.y + (i * z.h) / n))
	const out: Rect[] = []
	for (let i = 0; i < n; i++) {
		const top = edges[i] ?? z.y
		const bottom = edges[i + 1] ?? z.y + z.h
		out.push(
			clampToWork(
				{
					x: z.x + g,
					y: top + g,
					w: Math.max(0, z.w - 2 * g),
					h: Math.max(MIN_SLOT_H, bottom - top - 2 * g),
				},
				work,
			),
		)
	}
	return out
}

/** Auto-tiled satellites each zone has to hold. Freely placed (anchored) panes don't count. */
export type ZoneLoad = Record<Direction, number>

export interface FitOpts {
	/** Narrowest tile a satellite gets. */
	minW: number
	/** Shortest tile a satellite gets. */
	minH: number
	/**
	 * Smallest the center itself may become. This is the terminal's own minimum,
	 * which tiles forced below it (a `minW`/`minH` under the terminal's) must not
	 * drag the center beneath. Defaults to the tile minimum.
	 */
	centerMinW?: number
	centerMinH?: number
	gap: number
}

/**
 * Clamp the span [start, end] into [lo, hi] along one axis, never letting it
 * shrink below `min`. When [lo, hi] is itself narrower than `min` no span can
 * honor every zone, so the span is returned as it was and the zones degrade
 * instead of the center.
 */
function fitSpan(
	start: number,
	end: number,
	lo: number,
	hi: number,
	min: number,
): [number, number] {
	if (hi - lo < min) return [start, end]
	const s = Math.min(Math.max(start, lo), hi - min)
	return [s, Math.max(Math.min(end, hi), s + min)]
}

/**
 * Pull the center in just far enough that every zone holding satellites can
 * give each of them a window of at least the terminal's minimum size.
 *
 * Terminals refuse to go below that size and grow a too-small request back
 * while keeping the window's top-left corner, so a tile cut from a squeezed zone
 * spills over the center (left/up zones) or off the screen (right/down zones)
 * and never shrinks with the center. Only the edges that intrude on a
 * populated zone move; empty zones don't constrain, so the center may still
 * hug (or overhang, like an OS-snapped window's invisible frame) their edge.
 * Side columns need `minW` plus the gap on both sides; a top/bottom strip needs
 * `minH` plus the gap per satellite, because strips stack their tiles, and is
 * only as wide as the center, so the center can't be narrower than one tile.
 */
export function fitCenter(center: Rect, bounds: Rect, load: ZoneLoad, o: FitOpts): Rect {
	if (bounds.w <= 0 || bounds.h <= 0) return { ...center } // no usable work area to fit into
	const needW = o.minW + 2 * o.gap
	const needH = o.minH + 2 * o.gap
	const [x0, x1] = fitSpan(
		center.x,
		center.x + center.w,
		load.left > 0 ? bounds.x + needW : Number.NEGATIVE_INFINITY,
		load.right > 0 ? bounds.x + bounds.w - needW : Number.POSITIVE_INFINITY,
		Math.max(o.centerMinW ?? o.minW, load.up > 0 || load.down > 0 ? needW : 0),
	)
	const [y0, y1] = fitSpan(
		center.y,
		center.y + center.h,
		load.up > 0 ? bounds.y + load.up * needH : Number.NEGATIVE_INFINITY,
		load.down > 0 ? bounds.y + bounds.h - load.down * needH : Number.POSITIVE_INFINITY,
		o.centerMinH ?? o.minH,
	)
	return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
}

/** Keep a rect fully inside the current monitor's work area (on-screen). */
export function clampToWork(r: Rect, work: Rect): Rect {
	const a = work
	const w = Math.min(r.w, a.w)
	const h = Math.min(r.h, a.h)
	return {
		x: Math.max(a.x, Math.min(r.x, a.x + a.w - w)),
		y: Math.max(a.y, Math.min(r.y, a.y + a.h - h)),
		w,
		h,
	}
}
