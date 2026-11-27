/**
 * Dev preview of the office view, without a daemon or a session: six made-up agents cycle through
 * every activity (two keep a todo list, one is a plain shell). Drag a character onto a station or
 * out of the room and the effect the command center would carry out is printed on the last row.
 *
 *     bun apps/cli/scripts/office-preview.ts
 *
 * Keys: ←/→ select, 1-9 send the selection to a station, b todo board, q or Ctrl+C quit.
 */

import { BoxRenderable, createCliRenderer, fg, StyledText, TextRenderable } from "@opentui/core"
import type { ActivityKind, TodoItem } from "../src/app/activity"
import type { OfficeEffect } from "../src/cli/office/pointer"
import type { ActorInput } from "../src/cli/office/scene"
import { DEFAULT_PAIR_PROMPT, DEFAULT_STATIONS } from "../src/cli/office/stations"
import { createOfficeView } from "../src/cli/office/view"
import { ACCENT, BG, FG, FG_DIM, FG_MUTED } from "../src/cli/theme"
import { paletteColor } from "../src/core/colors"

/** How often every agent moves on to its next activity. */
const STEP_MS = 3000

const AGENT_KINDS: ActivityKind[] = [
	"thinking",
	"editing",
	"running",
	"reading",
	"searching",
	"browsing",
	"planning",
	"delegating",
	"messaging",
	"waiting",
	"idle",
	"spawning",
]
const SHELL_KINDS: ActivityKind[] = ["spawning", "shell", "running", "shell"]

const DETAIL: Partial<Record<ActivityKind, string>> = {
	editing: "scene.ts",
	running: "bun test",
	reading: "pointer.ts",
	searching: "TODO",
	browsing: "docs.rs",
	planning: "plan the work",
	delegating: "survey the repo",
	messaging: "→ pollux",
	waiting: "needs your answer",
}

interface Member {
	id: string
	agent?: string
	/** Which activity of its cycle the member starts on. */
	offset: number
	/** Keeps a todo list that advances with the steps. */
	todos: boolean
}

const CAST: Member[] = [
	{ id: "castor", agent: "claude", offset: 0, todos: true },
	{ id: "pollux", agent: "codex", offset: 3, todos: false },
	{ id: "optio", agent: "claude", offset: 6, todos: true },
	{ id: "legatus", agent: "gemini", offset: 9, todos: false },
	{ id: "tribunus", agent: "claude", offset: 2, todos: false },
	{ id: "vexillum", offset: 0, todos: false },
]

const TODO_TEXTS = ["read the spec", "write the scene", "wire the view", "run the tests"]

function todosAt(step: number, seed: number): TodoItem[] {
	const done = (step + seed) % (TODO_TEXTS.length + 1)
	return TODO_TEXTS.map((text, i) => ({
		id: String(i),
		text,
		state: i < done ? "done" : i === done ? "active" : "pending",
	}))
}

function describeEffect(effect: OfficeEffect): string {
	switch (effect.type) {
		case "dismiss":
			return `dismiss ${effect.pane}`
		case "interrupt":
			return `interrupt ${effect.pane}`
		case "prompt":
			return `prompt ${effect.pane} (${effect.station}): ${effect.text}`
		case "ask":
			return `ask ${effect.pane}: type a prompt`
		case "focus":
			return `focus ${effect.pane}`
		case "board":
			return "todo board"
		case "refuse":
			return `refused: ${effect.message}`
	}
}

const renderer = await createCliRenderer({ exitOnCtrlC: true, targetFps: 30, useMouse: true })
renderer.setBackgroundColor(BG)

const root = new BoxRenderable(renderer, {
	id: "root",
	flexDirection: "column",
	flexGrow: 1,
	backgroundColor: BG,
})
renderer.root.add(root)

// The office fills everything above the readout row.
const host = new BoxRenderable(renderer, { id: "host", flexGrow: 1, position: "relative" })
root.add(host)

const readout = new TextRenderable(renderer, {
	id: "readout",
	content: new StyledText([
		fg(FG_DIM)("drag a character onto a station · 1-9 send the selection · b board · q quit"),
	]),
	flexShrink: 0,
	height: 1,
	paddingX: 2,
	wrapMode: "none",
	truncate: true,
	selectable: false,
})
root.add(readout)

let printed = 0
function onEffect(effect: OfficeEffect | null): void {
	if (!effect) return
	printed++
	readout.content = new StyledText([
		fg(ACCENT)(`${printed} `),
		fg(effect.type === "refuse" ? FG_MUTED : FG)(describeEffect(effect)),
	])
	if (effect.type === "board") office.toggleBoard()
}

const office = createOfficeView(renderer, { onEffect })
host.add(office.node)

// What each member did last, to know when its activity changed.
const history = new Map<string, { kind: ActivityKind; since: number }>()
let step = 0

function inputs(): ActorInput[] {
	const now = Date.now()
	return CAST.map((member, index) => {
		const cycle = member.agent ? AGENT_KINDS : SHELL_KINDS
		const kind = cycle[(step + member.offset) % cycle.length] ?? "idle"
		const before = history.get(member.id)
		const since = before && before.kind === kind ? before.since : now
		history.set(member.id, { kind, since })
		return {
			id: member.id,
			color: paletteColor(index),
			activity: {
				kind,
				detail: DETAIL[kind] ?? "",
				agent: member.agent,
				todos: member.todos ? todosAt(step, index) : [],
				helpers: kind === "delegating" ? 2 : 0,
				since,
			},
			task: member.todos ? "the office preview" : undefined,
		}
	})
}

office.show([...DEFAULT_STATIONS], DEFAULT_PAIR_PROMPT)
office.node.visible = true
office.sync(inputs())

const timer = setInterval(() => {
	step++
	office.sync(inputs())
	// the messaging agent writes to its neighbour
	office.message("castor", "pollux")
}, STEP_MS)

function quit(): void {
	clearInterval(timer)
	renderer.destroy()
	process.exit(0)
}

renderer.keyInput.on("keypress", (key) => {
	if (key.sequence === "q") quit()
	else if (key.name === "left") office.selectStep(-1)
	else if (key.name === "right") office.selectStep(1)
	else if (key.sequence === "b") office.toggleBoard()
	else if (key.sequence !== undefined && /^[1-9]$/.test(key.sequence)) {
		onEffect(office.station(Number(key.sequence)))
	}
})

renderer.start()
