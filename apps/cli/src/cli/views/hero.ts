import {
	BoxRenderable,
	bold,
	type CliRenderer,
	fg,
	StyledText,
	TextRenderable,
} from "@opentui/core"
import type { LogEntry } from "../logstore"
import { logEntryChunks } from "../styled"
import { ACCENT, BG, FG, FG_MUTED } from "../theme"
import { createLogo } from "./brand"

/** Log lines echoed under the hint. */
export const HERO_RECENT_LINES = 3
/** Symbol height in terminal rows: what is left once the text and some air are accounted for. */
const LOGO_ROWS_MIN = 6
const LOGO_ROWS_MAX = 14
const AIR_ROWS = 12
/** Rows below the symbol: gap, tagline, gap, hint. */
const TEXT_ROWS = 4
/** Rows the echoed log takes: gap and its lines. */
const RECENT_ROWS = 1 + HERO_RECENT_LINES

export interface Hero {
	node: BoxRenderable
	/** Re-fit to a content area `contentHeight` rows tall: the symbol grows, short areas shed parts. */
	fit(contentHeight: number): void
	/** Echo the latest log lines beneath the hint. */
	setRecent(entries: readonly LogEntry[]): void
}

/** The launcher's empty state: the symbol, the tagline and the two keys that matter. */
export function createHero(renderer: CliRenderer): Hero {
	const node = new BoxRenderable(renderer, {
		id: "hero",
		flexDirection: "column",
		flexGrow: 1,
		alignItems: "center",
		justifyContent: "center",
	})

	const logo = createLogo(renderer, {
		kind: "symbol",
		cols: LOGO_ROWS_MIN * 2,
		rows: LOGO_ROWS_MIN,
		bg: BG,
		id: "hero-logo",
	})
	node.add(logo.node)
	node.add(
		new TextRenderable(renderer, {
			id: "hero-tagline",
			content: new StyledText([bold(fg(FG)("Your terminal, in formation."))]),
			marginTop: 1,
			selectable: false,
		}),
	)
	node.add(
		new TextRenderable(renderer, {
			id: "hero-hint",
			content: new StyledText([
				fg(ACCENT)("n"),
				fg(FG_MUTED)(" new session   "),
				fg(ACCENT)("↵"),
				fg(FG_MUTED)(" open selected"),
			]),
			marginTop: 1,
			selectable: false,
		}),
	)
	const recent = new BoxRenderable(renderer, {
		id: "hero-recent",
		flexDirection: "column",
		alignItems: "center",
		marginTop: 1,
	})
	node.add(recent)

	let seq = 0
	return {
		node,
		fit(contentHeight) {
			const rows = Math.max(LOGO_ROWS_MIN, Math.min(LOGO_ROWS_MAX, contentHeight - AIR_ROWS))
			logo.resize(rows * 2, rows)
			logo.node.visible = contentHeight >= rows + TEXT_ROWS
			recent.visible = contentHeight >= rows + TEXT_ROWS + RECENT_ROWS
		},
		setRecent(entries) {
			for (const child of [...recent.getChildren()]) child.destroy()
			for (const entry of entries.slice(-HERO_RECENT_LINES)) {
				recent.add(
					new TextRenderable(renderer, {
						id: `hero-log-${seq++}`,
						content: new StyledText(logEntryChunks(entry)),
					}),
				)
			}
		},
	}
}
