import { type CliRenderer, FrameBufferRenderable } from "@opentui/core"
import { animateOnce } from "../anim"
import { drawLogo, type LogoKind, rasterLogo } from "../logo"
import { createCanvas, flushHalfBlocks, hexToInt } from "../pixels"
import { ACCENT, ACCENT_BRIGHT, FG } from "../theme"

/** What the light pass looks like at one instant: rows built up from the bottom, a glow band. */
export interface LogoPaint {
	reveal?: number
	sweep?: number | null
}

export interface Logo {
	node: FrameBufferRenderable
	/** Draw the logo (at rest by default) into its framebuffer. */
	paint(opts?: LogoPaint): void
	/** Re-fit the logo to `cols` × `rows` terminal cells (two pixel rows per cell row). */
	resize(cols: number, rows: number): void
	/** Launch animation: the mark builds up from the bottom, then a light sweeps across. */
	intro(): void
	/** Shorter light pass across the mark, played when a session opens or is created. */
	sweep(): void
}

/**
 * The ordo logo as a half-block pixel canvas: white ink, lavender panes, over `bg`
 * (which must be the color it sits on). One light pass runs at a time; each
 * settles back to the resting mark.
 */
export function createLogo(
	renderer: CliRenderer,
	opts: { kind: LogoKind; cols: number; rows: number; bg: string; id?: string },
): Logo {
	const colors = {
		bg: hexToInt(opts.bg),
		ink: hexToInt(FG),
		pane: hexToInt(ACCENT),
		glow: hexToInt(ACCENT_BRIGHT),
	}
	let cols = Math.max(1, Math.floor(opts.cols))
	let rows = Math.max(1, Math.floor(opts.rows))
	let canvas = createCanvas(cols, rows * 2, colors.bg)
	let raster = rasterLogo(opts.kind, cols, rows * 2)
	let last: LogoPaint = {}

	const node = new FrameBufferRenderable(renderer, {
		id: opts.id ?? `logo-${opts.kind}`,
		width: cols,
		height: rows,
		flexShrink: 0,
		// The framebuffer is resized by layout; whatever was drawn before is stale.
		onSizeChange: () => paint(last),
	})

	function paint(p: LogoPaint = {}): void {
		last = p
		drawLogo(canvas, raster, 0, 0, colors, p)
		flushHalfBlocks(canvas, node.frameBuffer, 1)
		node.requestRender()
	}

	function resize(nextCols: number, nextRows: number): void {
		const c = Math.max(1, Math.floor(nextCols))
		const r = Math.max(1, Math.floor(nextRows))
		if (c === cols && r === rows) return
		cols = c
		rows = r
		canvas = createCanvas(cols, rows * 2, colors.bg)
		raster = rasterLogo(opts.kind, cols, rows * 2)
		node.width = cols
		node.height = rows
		paint(last)
	}

	let busy = false
	function pass(duration: number, tick: (t: number) => void): void {
		if (busy || !node.visible) return
		busy = true
		animateOnce(
			(t) => {
				try {
					tick(t)
				} catch {}
			},
			{
				duration,
				ease: "inOutSine",
				onDone: () => {
					busy = false
					try {
						paint()
					} catch {}
				},
			},
		)
	}

	paint()
	return {
		node,
		paint,
		resize,
		intro: () =>
			pass(1200, (t) => {
				if (t < 0.4) paint({ reveal: t / 0.4, sweep: null })
				else paint({ sweep: -3 + ((t - 0.4) / 0.6) * (cols + 6) })
			}),
		sweep: () => pass(700, (t) => paint({ sweep: -3 + t * (cols + 6) })),
	}
}
