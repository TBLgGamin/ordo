import {
	BoxRenderable,
	bold,
	type CliRenderer,
	fg,
	StyledText,
	TextRenderable,
} from "@opentui/core"
import { animateOnce } from "../anim"
import { ACCENT, FG, FG_MUTED, mixHex } from "../theme"

export interface StatusCommand {
	/** Stable handle for `flash`. */
	id: string
	/** The key (or glyph) that fires the command. */
	key: string
	label: string
	/** Label used when the bar is compact; defaults to `label`. */
	short?: string
	onClick: () => void
}

export interface StatusBar {
	node: BoxRenderable
	/** Replace the chips. */
	setCommands(commands: readonly StatusCommand[]): void
	/** Micro-flash the label of the command that just fired. */
	flash(id: string): void
	/** Short labels and tighter spacing. */
	setCompact(compact: boolean): void
}

/** One borderless strip of clickable command chips: the key in accent, its label muted. */
export function createStatusBar(renderer: CliRenderer): StatusBar {
	const node = new BoxRenderable(renderer, {
		id: "statusBar",
		flexDirection: "row",
		flexShrink: 0,
		columnGap: 3,
		marginTop: 1,
		height: 1,
	})

	const chips = new Map<string, { text: TextRenderable; command: StatusCommand }>()
	let compact = false

	function paint(id: string, ink: string = FG_MUTED): void {
		const chip = chips.get(id)
		if (!chip) return
		const { key, label, short } = chip.command
		chip.text.content = new StyledText([
			bold(fg(ACCENT)(key)),
			fg(ink)(` ${compact ? (short ?? label) : label}`),
		])
	}

	return {
		node,
		setCommands(commands) {
			for (const chip of chips.values()) chip.text.destroy()
			chips.clear()
			for (const command of commands) {
				const text = new TextRenderable(renderer, {
					id: `cmd-${command.id}`,
					content: "",
					flexShrink: 0,
					wrapMode: "none",
					selectable: false,
					onMouseDown: () => command.onClick(),
				})
				node.add(text)
				chips.set(command.id, { text, command })
				paint(command.id)
			}
		},
		flash(id) {
			if (!chips.has(id)) return
			animateOnce(
				(t) => {
					try {
						paint(id, mixHex(FG, FG_MUTED, t))
					} catch {}
				},
				{ duration: 350 },
			)
		},
		setCompact(next) {
			compact = next
			node.columnGap = compact ? 2 : 3
			for (const id of chips.keys()) paint(id)
		},
	}
}
