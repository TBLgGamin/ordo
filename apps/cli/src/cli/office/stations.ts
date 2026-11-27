import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { dirname } from "node:path"
import { z } from "zod"
import { errMessage } from "../../core/errors"
import { truncate } from "../format"

/** What dropping an agent on a station does. */
export type StationAction = "dismiss" | "interrupt" | "ask" | "prompt"

/**
 * Station art names. door, coffee (mug), megaphone (phone), board, tests (clipboard), review
 * (magnifier) and ship (floppy) are the original built-ins'; broom, book, map, scroll, bug, wrench,
 * bulb, mail and box belong to the rest of the library; note, rocket, chat and star are there for
 * custom stations from office.json.
 */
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
	"broom",
	"bulb",
	"map",
	"mail",
	"box",
	"scroll",
] as const

export type IconName = (typeof ICON_NAMES)[number]

export interface Station {
	id: string
	/** At most 12 characters, and the library keeps to 8: the label has to fit under its 8 px tile. */
	label: string
	icon: IconName
	action: StationAction
	/** Text sent to the agent's CLI for `prompt` stations; `{name}` is the agent's pane id. */
	prompt?: string
}

/** A station of the library or of office.json, and whether the room shows it. */
export interface LibraryEntry {
	station: Station
	enabled: boolean
	/** Defined by the user's office.json instead of shipped with ordo. */
	custom: boolean
}

interface Shipped {
	station: Station
	/** Whether a fresh install shows it. */
	on: boolean
}

/**
 * Everything ordo ships, in room order: slots are handed out in this order, so the stations used
 * most come first (and get the hotkeys). The door, the board, the mug, the phone and the five
 * after them are on from the start, together with four more; the rest wait in the picker (`s`).
 */
const SHIPPED: readonly Shipped[] = [
	{ on: true, station: { id: "door", label: "dismiss", icon: "door", action: "dismiss" } },
	{
		on: true,
		station: {
			id: "board",
			label: "todos",
			icon: "board",
			action: "prompt",
			prompt:
				"Write or update your task list for the work you are doing now, then call ordo's set_status tool with a one-line status and your current task.",
		},
	},
	{ on: true, station: { id: "coffee", label: "pause", icon: "coffee", action: "interrupt" } },
	{
		on: true,
		station: {
			id: "tests",
			label: "tests",
			icon: "tests",
			action: "prompt",
			prompt:
				"Run the project's tests now. If anything fails, fix it and run them again until they pass. Report the result in one line.",
		},
	},
	{ on: true, station: { id: "megaphone", label: "ask", icon: "megaphone", action: "ask" } },
	{
		on: true,
		station: {
			id: "ship",
			label: "save",
			icon: "ship",
			action: "prompt",
			prompt:
				"Commit your finished work now with a clear Conventional Commit message. Do not push.",
		},
	},
	{
		on: true,
		station: {
			id: "review",
			label: "review",
			icon: "review",
			action: "prompt",
			prompt:
				"Review your own uncommitted changes (git diff) for bugs, leftovers and missed edge cases. Fix what you find, then summarize in three lines or fewer.",
		},
	},
	{
		on: true,
		station: {
			id: "lint",
			label: "lint",
			icon: "broom",
			action: "prompt",
			prompt:
				"Run the project's linter and formatter now and fix everything they report, without silencing rules or loosening the config. Re-run until both are clean, then report the result in one line.",
		},
	},
	{
		on: true,
		station: {
			id: "docs",
			label: "docs",
			icon: "book",
			action: "prompt",
			prompt:
				"Update the documentation for the changes you just made: README, docs pages, doc comments and changelog entries that are now out of date. Keep it short and accurate, then list the files you touched.",
		},
	},
	{
		on: true,
		station: {
			id: "plan",
			label: "plan",
			icon: "map",
			action: "prompt",
			prompt:
				"Pause and write a short step-by-step plan for the rest of this task (at most eight steps), marking what is already done. Then carry on with the next step.",
		},
	},
	{
		on: true,
		station: {
			id: "summary",
			label: "summary",
			icon: "scroll",
			action: "prompt",
			prompt:
				"Summarize your progress in a few lines: what is done, what you are working on and what is left. Mention anything that blocks you or needs a decision from me.",
		},
	},
	{
		on: false,
		station: {
			id: "fix",
			label: "fix",
			icon: "bug",
			action: "prompt",
			prompt:
				"Find and fix the root cause of the failure you last hit, not just its symptom. Re-run whatever failed to prove it is fixed, then say in a line or two what was wrong.",
		},
	},
	{
		on: false,
		station: {
			id: "refactor",
			label: "refactor",
			icon: "wrench",
			action: "prompt",
			prompt:
				"Simplify the code you just wrote without changing what it does: remove duplication, dead code and needless abstraction, and sharpen unclear names. Run the tests afterwards to confirm nothing changed, and summarize in a few lines.",
		},
	},
	{
		on: false,
		station: {
			id: "explain",
			label: "explain",
			icon: "bulb",
			action: "prompt",
			prompt:
				"Explain in a few lines what you changed and why, and point out anything I should look at more closely.",
		},
	},
	{
		on: false,
		station: {
			id: "pr",
			label: "open PR",
			icon: "mail",
			action: "prompt",
			prompt:
				"Push your work on a branch (create one if you are on the default branch) and open a pull request with a clear title and a short description of what changed and why. Print the link when you are done.",
		},
	},
	{
		on: false,
		station: {
			id: "deps",
			label: "deps",
			icon: "box",
			action: "prompt",
			prompt:
				"Check the project's dependencies for outdated or vulnerable packages with the package manager's own commands. Update what can be updated safely, run the tests after each batch, and list what you left alone and why.",
		},
	},
]

/** Every station ordo ships, frozen, in room order (see `SHIPPED`). */
export const STATION_LIBRARY: readonly Station[] = Object.freeze(
	SHIPPED.map((s) => Object.freeze(s.station)),
)

const ON_BY_DEFAULT = new Set(SHIPPED.filter((s) => s.on).map((s) => s.station.id))

/**
 * The stations a fresh install shows: the part of the library that is on from the start. Frozen: a
 * layout only reads them and `loadStations` hands out copies.
 */
export const DEFAULT_STATIONS: readonly Station[] = Object.freeze(
	STATION_LIBRARY.filter((s) => ON_BY_DEFAULT.has(s.id)),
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

/** Room for every library station, `pair`, a good many of the user's own, and the odd duplicate. */
const MAX_ENTRIES = 64

const fileSchema = z.object({ stations: z.array(entrySchema).max(MAX_ENTRIES).default([]) })

/** One station while office.json is being merged in. */
interface Slot {
	station: Station
	custom: boolean
	/** Whether the library shows it when office.json says nothing (always, for a custom one). */
	on: boolean
	/** The last `enabled` an entry gave it. */
	asked: boolean | undefined
	/** An entry gave it a prompt: the user defined it, so it shows unless told not to. */
	defined: boolean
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

function isMissing(err: unknown): boolean {
	const code = err instanceof Error && "code" in err ? err.code : undefined
	return code === "ENOENT" || code === "ENOTDIR"
}

/** The stations the room shows: the enabled entries, in order. */
export function enabledStations(entries: readonly LibraryEntry[]): Station[] {
	return entries.filter((e) => e.enabled).map((e) => e.station)
}

/** What the library gives a fresh install: every shipped station, switched on as shipped. */
function shippedEntries(): LibraryEntry[] {
	return STATION_LIBRARY.map((s) => ({
		station: { ...s },
		enabled: ON_BY_DEFAULT.has(s.id),
		custom: false,
	}))
}

/**
 * The station library as the user has it: every shipped station and every station `office.json`
 * defines, each with its on/off state, in the order the room hands out slots (shipped first, then
 * the user's, in file order):
 *
 *     { "stations": [
 *       { "id": "tests", "prompt": "Run bun run ci and fix every failure." },
 *       { "id": "refactor", "enabled": true },
 *       { "id": "changelog", "label": "log", "icon": "note", "prompt": "Update the changelog." },
 *       { "id": "review", "enabled": false }
 *     ] }
 *
 * An entry names a shipped station by `id` and changes it: `door`, `coffee` and `megaphone` accept
 * only `label` and `enabled`; every other shipped station also takes `icon` and `prompt`. `enabled`
 * switches a station on or off whatever the library says; an entry that gives a prompt without
 * `enabled` defines the station, so it is on. `pair` (the prompt for dropping an agent on another
 * agent's desk) accepts `prompt` and `enabled`. Any other id defines a new prompt station and needs
 * a `prompt`. A missing file silently means the shipped defaults; a broken one means the defaults
 * plus a `warning`.
 */
export function loadLibrary(path: string): {
	entries: LibraryEntry[]
	pairPrompt: string | null
	warning?: string
} {
	const defaults = () => ({
		entries: shippedEntries(),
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
		return isMissing(err) ? defaults() : broken(errMessage(err))
	}

	let json: unknown
	try {
		json = JSON.parse(text)
	} catch (err) {
		return broken(errMessage(err))
	}
	const parsed = fileSchema.safeParse(json)
	if (!parsed.success) return broken(describeIssue(parsed.error))

	const table = new Map<string, Slot>()
	for (const s of STATION_LIBRARY) {
		table.set(s.id, {
			station: { ...s },
			custom: false,
			on: ON_BY_DEFAULT.has(s.id),
			asked: undefined,
			defined: false,
		})
	}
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
				if (entry.prompt !== undefined) {
					slot.station.prompt = entry.prompt
					slot.defined = true
				}
			}
			if (entry.enabled !== undefined) slot.asked = entry.enabled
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
			custom: true,
			on: true,
			asked: entry.enabled,
			defined: true,
		})
	}

	const result: { entries: LibraryEntry[]; pairPrompt: string | null; warning?: string } = {
		entries: [...table.values()].map((s) => ({
			station: s.station,
			enabled: s.asked ?? (s.defined ? true : s.on),
			custom: s.custom,
		})),
		pairPrompt: pairEnabled ? pairPrompt : null,
	}
	if (missingPrompt.length > 0) {
		result.warning = `office.json: ${missingPrompt.map((id) => `station "${id}" needs a prompt`).join("; ")}`
	}
	return result
}

/** The stations to show, merged from the library and the user's `office.json`: `loadLibrary`'s enabled ones. */
export function loadStations(path: string): {
	stations: Station[]
	pairPrompt: string | null
	warning?: string
} {
	const { entries, pairPrompt, warning } = loadLibrary(path)
	const result: { stations: Station[]; pairPrompt: string | null; warning?: string } = {
		stations: enabledStations(entries),
		pairPrompt,
	}
	if (warning !== undefined) result.warning = warning
	return result
}

/** office.json as a toggle sees it: an object whose `stations`, when there, is a list. Other fields pass through. */
const rawFileSchema = z.looseObject({ stations: z.array(z.unknown()).optional() })

/** One station entry as a toggle sees it: an object with an id. Other fields pass through. */
const rawEntrySchema = z.looseObject({ id: z.string() })

/** Write next to `path`, then rename over it: a reader never sees half a file. */
function atomicWrite(path: string, content: string): void {
	mkdirSync(dirname(path), { recursive: true })
	const tmp = `${path}.${process.pid}.${Date.now().toString(36)}.tmp`
	try {
		writeFileSync(tmp, content)
		renameSync(tmp, path)
	} catch (err) {
		try {
			rmSync(tmp, { force: true })
		} catch {}
		throw err
	}
}

/**
 * Record which stations the user switched on or off in `office.json`, keeping everything else in
 * the file as it is: every other entry and field stays, an existing entry for a station only gets
 * its `enabled` set (the last one, when an id appears twice), and a station without an entry gets
 * `{ id, enabled }` appended. The file and its folder are created when missing; the write goes
 * through a temp file and a rename. A file that is not a JSON object with a `stations` list, or
 * that the loader would turn down once the toggles are in (a bad entry, too many entries), is left
 * untouched and the call throws: better a lost toggle than a lost or half-mended config.
 */
export function saveStationToggles(path: string, toggles: Readonly<Record<string, boolean>>): void {
	let text: string | undefined
	try {
		text = decodeText(readFileSync(path))
	} catch (err) {
		if (!isMissing(err)) throw err
	}
	let root: z.infer<typeof rawFileSchema> = {}
	if (text !== undefined && text.trim() !== "") {
		let json: unknown
		try {
			json = JSON.parse(text)
		} catch (err) {
			throw new Error(`office.json is not valid JSON (${errMessage(err)}); left as it is`)
		}
		const parsed = rawFileSchema.safeParse(json)
		if (!parsed.success) {
			throw new Error(`office.json: ${describeIssue(parsed.error)}; left as it is`)
		}
		root = parsed.data
	}

	const stations = [...(root.stations ?? [])]
	for (const [id, enabled] of Object.entries(toggles)) {
		const at = stations.findLastIndex((e) => {
			const entry = rawEntrySchema.safeParse(e)
			return entry.success && entry.data.id === id
		})
		if (at < 0) stations.push({ id, enabled })
		else stations[at] = { ...rawEntrySchema.parse(stations[at]), enabled }
	}
	const next = { ...root, stations }
	const checked = fileSchema.safeParse(next)
	if (!checked.success)
		throw new Error(`office.json: ${describeIssue(checked.error)}; left as it is`)
	atomicWrite(path, `${JSON.stringify(next, null, 2)}\n`)
}

/** What a station without a prompt does, in the picker's words. */
const ACTION_DETAIL: Record<Exclude<StationAction, "prompt">, string> = {
	dismiss: "ends the agent's shell for good (asks first)",
	interrupt: "interrupts the agent, like Ctrl+C",
	ask: "lets you type a prompt for the agent",
}

/** One line on what a station does: the first line of its prompt, or what its action does. */
export function stationDetail(station: Station): string {
	if (station.action !== "prompt") return ACTION_DETAIL[station.action]
	for (const line of (station.prompt ?? "").split(/\r?\n/)) {
		const text = line.trim()
		if (text) return text
	}
	return ""
}

/** Fill `{name}` and `{other}` in a prompt template; a placeholder without a value is left as is. */
export function fillPrompt(template: string, vars: { name: string; other?: string }): string {
	return template.replace(/\{(name|other)\}/g, (match, key: string) =>
		key === "name" ? vars.name : (vars.other ?? match),
	)
}
