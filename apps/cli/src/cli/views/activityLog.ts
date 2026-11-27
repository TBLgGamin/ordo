import {
	BoxRenderable,
	type CliRenderer,
	ScrollBoxRenderable,
	StyledText,
	TextRenderable,
} from "@opentui/core"
import { animateOnce } from "../anim"
import { type LogEntry, LogStore } from "../logstore"
import { logEntryChunks } from "../styled"
import { ACCENT, SURFACE_HI } from "../theme"

/** Newest-first cap on the log lines actually rendered (full history in the store). */
export const MAX_LOG_LINES = 200

export interface ActivityLog {
	node: ScrollBoxRenderable
	/** Full history; the rendered log is a slice of it. */
	store: LogStore
	/** Store `entry`; when the current view shows it, render it with a short fade-in. */
	append(entry: LogEntry, verbose: boolean): void
	/** Rebuild the whole visible log from the store (used when toggling verbose). */
	render(verbose: boolean): void
	/** Scroll by `by` lines (negative = back in time). */
	scrollBy(by: number): void
}

/**
 * The activity log: scroll back (mouse wheel, page keys) through what has happened.
 * Curated by default; the verbose view shows everything, with timestamps.
 */
export function createActivityLog(renderer: CliRenderer): ActivityLog {
	const store = new LogStore()
	const node = new ScrollBoxRenderable(renderer, {
		id: "logScroll",
		flexGrow: 1,
		scrollY: true,
		scrollX: false,
		verticalScrollbarOptions: {
			showArrows: false,
			trackOptions: { foregroundColor: ACCENT, backgroundColor: SURFACE_HI },
		},
	})
	// A click must not hand the keys to the box: the global handler owns them.
	node.focusable = false
	const lines = new BoxRenderable(renderer, { id: "logBox", flexDirection: "column" })
	node.add(lines)

	let seq = 0

	function trim(): void {
		const children = [...lines.getChildren()]
		const excess = children.length - MAX_LOG_LINES
		for (let i = 0; i < excess; i++) children[i]?.destroy()
	}

	/** Pin the log to its newest line (re-applied after layout, so growth is included). */
	function scrollToEnd(): void {
		node.scrollTo(Number.POSITIVE_INFINITY)
	}

	return {
		node,
		store,
		append(entry, verbose) {
			store.push(entry)
			if (!store.shows(entry, verbose)) return
			const paint = (alpha: number) => logEntryChunks(entry, { timestamps: verbose, alpha })
			const text = new TextRenderable(renderer, {
				id: `log-${seq++}`,
				content: new StyledText(paint(0)),
			})
			lines.add(text)
			trim()
			scrollToEnd()
			animateOnce(
				(t) => {
					try {
						text.content = new StyledText(paint(t))
					} catch {}
				},
				{ duration: 260 },
			)
		},
		render(verbose) {
			for (const child of [...lines.getChildren()]) child.destroy()
			for (const entry of store.visible(verbose, MAX_LOG_LINES)) {
				lines.add(
					new TextRenderable(renderer, {
						id: `log-${seq++}`,
						content: new StyledText(logEntryChunks(entry, { timestamps: verbose })),
					}),
				)
			}
			scrollToEnd()
		},
		scrollBy: (by) => node.scrollBy(by),
	}
}
