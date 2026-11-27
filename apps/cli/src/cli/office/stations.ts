import { readFileSync } from "node:fs"
import { z } from "zod"
import { truncate } from "../format"

/** What dropping an agent on a station does. */
export type StationAction = "dismiss" | "interrupt" | "ask" | "prompt"

export const ICON_NAMES = [
	"door",
	"coffee",
	"megaphone",
	"board",
	"tests",
	"review",
	"ship",
	"note",
	"book",
	"bug",
	"rocket",
	"wrench",
	"chat",
	"star",
] as const

export type IconName = (typeof ICON_NAMES)[number]

export interface Station {
	id: string
	/** At most 12 characters: the label has to fit under its tile. */
	label: string
	icon: IconName
	action: StationAction
	/** Text sent to the agent's CLI for `prompt` stations; `{name}` is the agent's pane id. */
	prompt?: string
}

const BUILTIN: Station[] = [
	{ id: "door", label: "dismiss", icon: "door", action: "dismiss" },
	{
		id: "board",
		label: "todos",
		icon: "board",
		action: "prompt",
		prompt:
			"Write or update your task list for the work you are doing now, then call ordo's set_status tool with a one-line status and your current task.",
	},
	{ id: "coffee", label: "pause", icon: "coffee", action: "interrupt" },
	{
		id: "tests",
		label: "run tests",
		icon: "tests",
		action: "prompt",
		prompt:
			"Run the project's tests now. If anything fails, fix it and run them again until they pass. Report the result in one line.",
	},
	{ id: "megaphone", label: "ask", icon: "megaphone", action: "ask" },
	{
		id: "ship",
		label: "save work",
		icon: "ship",
		action: "prompt",
		prompt: "Commit your finished work now with a clear Conventional Commit message. Do not push.",
	},
	{
		id: "review",
		label: "review",
		icon: "review",
		action: "prompt",
		prompt:
			"Review your own uncommitted changes (git diff) for bugs, leftovers and missed edge cases. Fix what you find, then summarize in three lines or fewer.",
	},
]

/** The built-in stations, frozen: a layout only reads them and `loadStations` hands out copies. */
export const DEFAULT_STATIONS: readonly Station[] = Object.freeze(
	BUILTIN.map((s) => Object.freeze(s)),
)

/** Sent when an agent is dropped on another agent's desk; `{name}` is the dropped agent, `{other}` the desk's owner. */
export const DEFAULT_PAIR_PROMPT =
	"Sync with {other}: use ordo's read_pane tool to see what {other} is doing, then use send_message to agree on who does what. Continue your own work afterwards."

/** Built-ins whose behaviour is fixed: a user file can only relabel or disable them. */
const FIXED_ACTION: Record<string, true> = { door: true, coffee: true, megaphone: true }

const entrySchema = z.object({
	id: z.string().regex(/^[a-z][a-z0-9-]{0,23}$/),
	label: z.string().min(1).max(12).optional(),
	icon: z.enum(ICON_NAMES).optional(),
	prompt: z.string().min(1).max(2000).optional(),
	enabled: z.boolean().optional(),
})

const fileSchema = z.object({ stations: z.array(entrySchema).max(24).default([]) })

interface Slot {
	station: Station
	enabled: boolean
}

function describeIssue(err: z.ZodError): string {
	const issue = err.issues[0]
	if (!issue) return "invalid file"
	const where = issue.path.length > 0 ? `${issue.path.join(".")}: ` : ""
	return truncate(`${where}${issue.message}`, 140)
}

/** File text as a string: UTF-8 with or without a BOM, or UTF-16LE (what PowerShell's `Out-File` writes). */
function decodeText(bytes: Buffer): string {
	if (bytes[0] === 0xff && bytes[1] === 0xfe) return bytes.toString("utf16le", 2)
	if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return bytes.toString("utf8", 3)
	return bytes.toString("utf8")
}

/**
 * The stations to show, merged from the built-ins and the user's `office.json`:
 *
 *     { "stations": [
 *       { "id": "tests", "prompt": "Run bun run ci and fix every failure." },
 *       { "id": "docs", "label": "docs", "icon": "book", "prompt": "Update the docs." },
 *       { "id": "review", "enabled": false }
 *     ] }
 *
 * `door`, `coffee` and `megaphone` accept only `label` and `enabled`; `board`, `tests`, `ship` and
 * `review` accept `label`, `icon`, `prompt` and `enabled`; `pair` (the prompt for dropping an agent
 * on another agent's desk) accepts `prompt` and `enabled`. Any other id defines a new prompt
 * station and needs a `prompt`. A missing file silently means the defaults; a broken one means the
 * defaults plus a `warning`.
 */
export function loadStations(path: string): {
	stations: Station[]
	pairPrompt: string | null
	warning?: string
} {
	const defaults = () => ({
		stations: DEFAULT_STATIONS.map((s) => ({ ...s })),
		pairPrompt: DEFAULT_PAIR_PROMPT as string | null,
	})
	const broken = (message: string) => ({
		...defaults(),
		warning: `office.json: ${message} — using defaults`,
	})

	let text: string
	try {
		text = decodeText(readFileSync(path))
	} catch (err) {
		const code = err instanceof Error && "code" in err ? err.code : undefined
		if (code === "ENOENT" || code === "ENOTDIR") return defaults()
		return broken(err instanceof Error ? err.message : String(err))
	}

	let json: unknown
	try {
		json = JSON.parse(text)
	} catch (err) {
		return broken(err instanceof Error ? err.message : String(err))
	}
	const parsed = fileSchema.safeParse(json)
	if (!parsed.success) return broken(describeIssue(parsed.error))

	const table = new Map<string, Slot>()
	for (const s of DEFAULT_STATIONS) table.set(s.id, { station: { ...s }, enabled: true })
	let pairPrompt = DEFAULT_PAIR_PROMPT
	let pairEnabled = true
	const missingPrompt: string[] = []

	for (const entry of parsed.data.stations) {
		if (entry.id === "pair") {
			if (entry.prompt !== undefined) pairPrompt = entry.prompt
			if (entry.enabled !== undefined) pairEnabled = entry.enabled
			continue
		}
		const slot = table.get(entry.id)
		if (slot) {
			if (entry.label !== undefined) slot.station.label = entry.label
			if (!Object.hasOwn(FIXED_ACTION, entry.id)) {
				if (entry.icon !== undefined) slot.station.icon = entry.icon
				if (entry.prompt !== undefined) slot.station.prompt = entry.prompt
			}
			if (entry.enabled !== undefined) slot.enabled = entry.enabled
			continue
		}
		if (entry.prompt === undefined) {
			// switching off a station that does not exist is not worth a warning
			if (entry.enabled !== false) missingPrompt.push(entry.id)
			continue
		}
		table.set(entry.id, {
			station: {
				id: entry.id,
				label: entry.label ?? entry.id.slice(0, 12),
				icon: entry.icon ?? "note",
				action: "prompt",
				prompt: entry.prompt,
			},
			enabled: entry.enabled ?? true,
		})
	}

	const result: { stations: Station[]; pairPrompt: string | null; warning?: string } = {
		stations: [...table.values()].filter((s) => s.enabled).map((s) => s.station),
		pairPrompt: pairEnabled ? pairPrompt : null,
	}
	if (missingPrompt.length > 0) {
		result.warning = `office.json: ${missingPrompt.map((id) => `station "${id}" needs a prompt`).join("; ")}`
	}
	return result
}

/** Fill `{name}` and `{other}` in a prompt template; a placeholder without a value is left as is. */
export function fillPrompt(template: string, vars: { name: string; other?: string }): string {
	return template.replace(/\{(name|other)\}/g, (match, key: string) =>
		key === "name" ? vars.name : (vars.other ?? match),
	)
}
