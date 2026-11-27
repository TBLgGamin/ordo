import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { z } from "zod"
import {
	DEFAULT_PAIR_PROMPT,
	DEFAULT_STATIONS,
	enabledStations,
	fillPrompt,
	ICON_NAMES,
	type LibraryEntry,
	loadLibrary,
	loadStations,
	STATION_LIBRARY,
	type Station,
	saveStationToggles,
	stationDetail,
} from "../src/cli/office/stations"

let dir: string
let n = 0

beforeAll(() => {
	dir = mkdtempSync(join(tmpdir(), "ordo-stations-"))
})

afterAll(() => {
	rmSync(dir, { recursive: true, force: true })
})

/** A path for a fresh office.json inside the temp folder. */
function fresh(): string {
	return join(dir, `office-${n++}.json`)
}

/** Write `content` (JSON text, or a value to serialize) as a fresh office.json and return its path. */
function put(content: unknown): string {
	const path = fresh()
	writeFileSync(path, typeof content === "string" ? content : JSON.stringify(content))
	return path
}

/** Write `content` as a fresh office.json and load it. */
function load(content: unknown) {
	return loadStations(put(content))
}

const ids = (stations: readonly { id: string }[]) => stations.map((s) => s.id)
const find = <T extends { id: string }>(stations: readonly T[], id: string): T | undefined =>
	stations.find((s) => s.id === id)
const entry = (entries: readonly LibraryEntry[], id: string) =>
	entries.find((e) => e.station.id === id)

const LIBRARY_IDS = [
	"door",
	"board",
	"coffee",
	"tests",
	"megaphone",
	"ship",
	"review",
	"lint",
	"docs",
	"plan",
	"summary",
	"fix",
	"refactor",
	"explain",
	"pr",
	"deps",
]
const DEFAULT_IDS = LIBRARY_IDS.slice(0, 11)

describe("the library", () => {
	test("ships sixteen stations in room order, the built-ins first", () => {
		expect(ids(STATION_LIBRARY)).toEqual(LIBRARY_IDS)
		expect(new Set(ids(STATION_LIBRARY)).size).toBe(STATION_LIBRARY.length)
	})

	test("every station has its own drawable icon, a label that fits an 8 px tile, and a real prompt", () => {
		const icons = new Set<string>()
		for (const s of STATION_LIBRARY) {
			expect(ICON_NAMES).toContain(s.icon)
			icons.add(s.icon)
			expect(s.label.length).toBeGreaterThan(0)
			// the label sits under an 8 px tile with a key and a space in front of it
			expect(s.label.length).toBeLessThanOrEqual(8)
			if (s.action === "prompt") {
				const prompt = s.prompt ?? ""
				expect(prompt.length).toBeGreaterThan(40)
				expect(prompt.length).toBeLessThanOrEqual(2000)
				expect(prompt.endsWith(".")).toBe(true)
				expect(prompt).not.toContain("{other}")
			} else {
				expect(s.prompt).toBeUndefined()
			}
		}
		expect(icons.size).toBe(STATION_LIBRARY.length)
	})

	test("the new stations are the obvious chores, each with its icon", () => {
		const made = (id: string) => {
			const s = find(STATION_LIBRARY, id)
			if (!s) throw new Error(`no station ${id}`)
			return s
		}
		for (const [id, label, icon, word] of [
			["lint", "lint", "broom", /lint/i],
			["docs", "docs", "book", /documentation/i],
			["refactor", "refactor", "wrench", /simplify/i],
			["explain", "explain", "bulb", /explain/i],
			["plan", "plan", "map", /plan/i],
			["pr", "open PR", "mail", /pull request/i],
			["deps", "deps", "box", /dependencies/i],
			["summary", "summary", "scroll", /summarize/i],
			["fix", "fix", "bug", /root cause/i],
		] as const) {
			expect(made(id)).toMatchObject({ label, icon, action: "prompt" })
			expect(made(id).prompt).toMatch(word)
		}
	})

	test("the built-ins keep their ids, actions and short labels", () => {
		expect(STATION_LIBRARY.slice(0, 7).map((s) => [s.id, s.label, s.action])).toEqual([
			["door", "dismiss", "dismiss"],
			["board", "todos", "prompt"],
			["coffee", "pause", "interrupt"],
			["tests", "tests", "prompt"],
			["megaphone", "ask", "ask"],
			["ship", "save", "prompt"],
			["review", "review", "prompt"],
		])
	})

	test("the built-ins and four more are on from the start; the rest wait in the picker", () => {
		expect(ids(DEFAULT_STATIONS)).toEqual(DEFAULT_IDS)
		expect(DEFAULT_STATIONS.map((s) => s.label)).toEqual([
			"dismiss",
			"todos",
			"pause",
			"tests",
			"ask",
			"save",
			"review",
			"lint",
			"docs",
			"plan",
			"summary",
		])
		for (const s of DEFAULT_STATIONS) expect(find(STATION_LIBRARY, s.id)).toBe(s)
	})

	test("the pair prompt names both agents", () => {
		expect(DEFAULT_PAIR_PROMPT).toContain("{other}")
	})
})

describe("stationDetail", () => {
	const prompt = (text: string): Station => ({
		id: "x",
		label: "x",
		icon: "note",
		action: "prompt",
		prompt: text,
	})

	test("a prompt station says the first line of its prompt", () => {
		expect(stationDetail(prompt("Run the tests.\nThen report."))).toBe("Run the tests.")
		expect(stationDetail(prompt("\r\n  \n  Lint it.  \r\nTwice."))).toBe("Lint it.")
		expect(stationDetail(prompt(""))).toBe("")
		const tests = find(STATION_LIBRARY, "tests")
		expect(stationDetail(tests ?? prompt(""))).toBe(tests?.prompt ?? "no such station")
	})

	test("the stations without a prompt say what dropping an agent on them does", () => {
		const detail = (id: string) => stationDetail(find(STATION_LIBRARY, id) ?? prompt(""))
		expect(detail("door")).toContain("shell")
		expect(detail("coffee")).toContain("interrupt")
		expect(detail("megaphone")).toContain("prompt")
	})
})

describe("loadLibrary", () => {
	test("without a file every shipped station is listed, on as shipped", () => {
		const { entries, pairPrompt, warning } = loadLibrary(join(dir, "none.json"))
		expect(ids(entries.map((e) => e.station))).toEqual(LIBRARY_IDS)
		expect(entries.filter((e) => e.enabled).map((e) => e.station.id)).toEqual(DEFAULT_IDS)
		expect(entries.every((e) => !e.custom)).toBe(true)
		expect(pairPrompt).toBe(DEFAULT_PAIR_PROMPT)
		expect(warning).toBeUndefined()
	})

	test("enabled switches a station on or off whatever the library says", () => {
		const { entries } = loadLibrary(
			put({
				stations: [
					{ id: "refactor", enabled: true },
					{ id: "lint", enabled: false },
					{ id: "door", enabled: false },
				],
			}),
		)
		expect(entry(entries, "refactor")?.enabled).toBe(true)
		expect(entry(entries, "lint")?.enabled).toBe(false)
		expect(entry(entries, "door")?.enabled).toBe(false)
		expect(entry(entries, "tests")?.enabled).toBe(true)
		expect(entry(entries, "fix")?.enabled).toBe(false)
		// switched-on stations take their library place, not the end of the file
		expect(ids(enabledStations(entries))).toEqual([
			"board",
			"coffee",
			"tests",
			"megaphone",
			"ship",
			"review",
			"docs",
			"plan",
			"summary",
			"refactor",
		])
	})

	test("an entry that gives a shipped station a prompt defines it: on, unless it says otherwise", () => {
		const { entries } = loadLibrary(
			put({
				stations: [
					{ id: "fix", prompt: "Fix it." },
					{ id: "deps", prompt: "Update everything.", enabled: false },
					{ id: "explain", label: "why" },
				],
			}),
		)
		expect(entry(entries, "fix")?.enabled).toBe(true)
		expect(entry(entries, "fix")?.station.prompt).toBe("Fix it.")
		expect(entry(entries, "deps")?.enabled).toBe(false)
		expect(entry(entries, "deps")?.station.prompt).toBe("Update everything.")
		// a relabel alone does not switch anything on
		expect(entry(entries, "explain")?.enabled).toBe(false)
		expect(entry(entries, "explain")?.station.label).toBe("why")
	})

	test("a later entry that only overrides a prompt does not undo an earlier switch-off", () => {
		const { entries } = loadLibrary(
			put({
				stations: [
					{ id: "tests", enabled: false },
					{ id: "tests", prompt: "Run bun run ci." },
				],
			}),
		)
		expect(entry(entries, "tests")?.enabled).toBe(false)
		expect(entry(entries, "tests")?.station.prompt).toBe("Run bun run ci.")
	})

	test("a station of the user's own is listed after the library, flagged custom, even when off", () => {
		const { entries } = loadLibrary(
			put({
				stations: [
					{ id: "changelog", label: "log", icon: "note", prompt: "Update the changelog." },
					{ id: "release", prompt: "Cut a release.", enabled: false },
				],
			}),
		)
		expect(entries.map((e) => e.station.id)).toEqual([...LIBRARY_IDS, "changelog", "release"])
		expect(entries.filter((e) => e.custom).map((e) => [e.station.id, e.enabled])).toEqual([
			["changelog", true],
			["release", false],
		])
		expect(
			ids(
				loadStations(put({ stations: [{ id: "release", prompt: "x", enabled: false }] })).stations,
			),
		).toEqual(DEFAULT_IDS)
	})

	test("an old custom `docs` definition overrides the shipped station in its place", () => {
		const { entries } = loadLibrary(
			put({
				stations: [
					{ id: "docs", label: "docs", icon: "book", prompt: "Update the docs for your changes." },
				],
			}),
		)
		expect(ids(entries.map((e) => e.station))).toEqual(LIBRARY_IDS)
		expect(entry(entries, "docs")).toEqual({
			station: {
				id: "docs",
				label: "docs",
				icon: "book",
				action: "prompt",
				prompt: "Update the docs for your changes.",
			},
			enabled: true,
			custom: false,
		})
	})

	test("pair is never listed", () => {
		const { entries, pairPrompt } = loadLibrary(
			put({ stations: [{ id: "pair", prompt: "Pair." }] }),
		)
		expect(entries.map((e) => e.station.id)).toEqual(LIBRARY_IDS)
		expect(pairPrompt).toBe("Pair.")
	})

	test("a broken file lists the shipped defaults and warns", () => {
		const { entries, warning } = loadLibrary(put("{ nope"))
		expect(entries.filter((e) => e.enabled).map((e) => e.station.id)).toEqual(DEFAULT_IDS)
		expect(warning).toMatch(/^office\.json: .+ — using defaults$/)
	})

	test("the entries are copies: editing them leaves the library alone", () => {
		const { entries } = loadLibrary(join(dir, "none.json"))
		const tests = entry(entries, "tests")
		if (tests) tests.station.prompt = "changed"
		expect(find(STATION_LIBRARY, "tests")?.prompt).not.toBe("changed")
	})
})

describe("enabledStations", () => {
	test("keeps the enabled entries' stations, in order", () => {
		const a: Station = { id: "a", label: "a", icon: "note", action: "prompt", prompt: "a" }
		const b: Station = { ...a, id: "b" }
		const c: Station = { ...a, id: "c" }
		expect(
			enabledStations([
				{ station: a, enabled: true, custom: false },
				{ station: b, enabled: false, custom: false },
				{ station: c, enabled: true, custom: true },
			]),
		).toEqual([a, c])
	})
})

describe("loadStations", () => {
	test("a missing file means the defaults, quietly", () => {
		const result = loadStations(join(dir, "does-not-exist.json"))
		expect(result.stations).toEqual([...DEFAULT_STATIONS])
		expect(result.pairPrompt).toBe(DEFAULT_PAIR_PROMPT)
		expect("warning" in result).toBe(false)
	})

	test("a path that runs through a plain file is also just missing", () => {
		const file = join(dir, "plain-file")
		writeFileSync(file, "x")
		expect("warning" in loadStations(join(file, "office.json"))).toBe(false)
	})

	test("an empty station list changes nothing", () => {
		const result = load({ stations: [] })
		expect(result.stations).toEqual([...DEFAULT_STATIONS])
		expect("warning" in result).toBe(false)
	})

	test("the result is a copy: editing it leaves the built-ins alone", () => {
		const result = load({})
		const tests = find(result.stations, "tests")
		expect(tests).toBeDefined()
		if (tests) tests.prompt = "changed"
		expect(find(DEFAULT_STATIONS, "tests")?.prompt).not.toBe("changed")
	})

	test("overriding a built-in's prompt, label and icon keeps its place and action", () => {
		const result = load({
			stations: [{ id: "tests", prompt: "Run bun run ci.", label: "ci", icon: "bug" }],
		})
		expect(ids(result.stations)).toEqual(ids(DEFAULT_STATIONS))
		expect(find(result.stations, "tests")).toEqual({
			id: "tests",
			label: "ci",
			icon: "bug",
			action: "prompt",
			prompt: "Run bun run ci.",
		})
		expect(find(result.stations, "review")).toEqual(find(DEFAULT_STATIONS, "review"))
		expect("warning" in result).toBe(false)
	})

	test("door, coffee and megaphone can only be relabelled or switched off", () => {
		const result = load({
			stations: [
				{ id: "door", label: "exit", icon: "star", prompt: "ignored" },
				{ id: "coffee", prompt: "ignored" },
				{ id: "megaphone", enabled: false },
			],
		})
		expect(find(result.stations, "door")).toEqual({
			id: "door",
			label: "exit",
			icon: "door",
			action: "dismiss",
		})
		expect(find(result.stations, "coffee")).toEqual(find(DEFAULT_STATIONS, "coffee"))
		expect(find(result.stations, "megaphone")).toBeUndefined()
	})

	test("a station can be switched off, and back on by a later entry", () => {
		const off = load({
			stations: [
				{ id: "review", enabled: false },
				{ id: "board", enabled: false },
			],
		})
		expect(ids(off.stations)).toEqual(DEFAULT_IDS.filter((id) => id !== "review" && id !== "board"))
		const back = load({
			stations: [
				{ id: "review", enabled: false },
				{ id: "review", enabled: true },
			],
		})
		expect(ids(back.stations)).toEqual(ids(DEFAULT_STATIONS))
	})

	test("a new id with a prompt becomes a station appended in file order", () => {
		const result = load({
			stations: [
				{
					id: "changelog",
					label: "log",
					icon: "note",
					prompt: "Update the changelog.",
				},
				{ id: "documentation-site-links", prompt: "Run the linter." },
			],
		})
		expect(ids(result.stations)).toEqual([
			...ids(DEFAULT_STATIONS),
			"changelog",
			"documentation-site-links",
		])
		expect(find(result.stations, "changelog")).toEqual({
			id: "changelog",
			label: "log",
			icon: "note",
			action: "prompt",
			prompt: "Update the changelog.",
		})
		// no label or icon given: the id cut to 12 characters and the generic note
		expect(find(result.stations, "documentation-site-links")).toMatchObject({
			label: "documentatio",
			icon: "note",
			action: "prompt",
		})
		expect("warning" in result).toBe(false)
	})

	test("a new id without a prompt is skipped with a warning", () => {
		const result = load({
			stations: [
				{ id: "changelog", label: "log" },
				{ id: "tests", label: "ci" },
			],
		})
		expect(find(result.stations, "changelog")).toBeUndefined()
		expect(find(result.stations, "tests")?.label).toBe("ci")
		expect(result.warning).toBe('office.json: station "changelog" needs a prompt')
	})

	test("every skipped station is named in the warning", () => {
		const result = load({ stations: [{ id: "a" }, { id: "b" }] })
		expect(result.warning).toBe(
			'office.json: station "a" needs a prompt; station "b" needs a prompt',
		)
	})

	test("pair: its prompt can be replaced or switched off, and it is never a tile", () => {
		const custom = load({ stations: [{ id: "pair", prompt: "Pair up with {other}." }] })
		expect(custom.pairPrompt).toBe("Pair up with {other}.")
		expect(find(custom.stations, "pair")).toBeUndefined()
		expect(ids(custom.stations)).toEqual(ids(DEFAULT_STATIONS))

		const off = load({ stations: [{ id: "pair", enabled: false }] })
		expect(off.pairPrompt).toBeNull()
		expect(ids(off.stations)).toEqual(ids(DEFAULT_STATIONS))
		expect("warning" in off).toBe(false)
	})

	test("invalid JSON falls back to the defaults with a warning", () => {
		const result = load("{ not json")
		expect(result.stations).toEqual([...DEFAULT_STATIONS])
		expect(result.pairPrompt).toBe(DEFAULT_PAIR_PROMPT)
		expect(result.warning).toMatch(/^office\.json: .+ — using defaults$/)
	})

	test("a file that is not a station list falls back too", () => {
		for (const bad of [
			[],
			{ stations: "tests" },
			{ stations: [{ label: "no id" }] },
			{ stations: [{ id: "Tests" }] },
			{ stations: [{ id: "tests", icon: "unicorn" }] },
			{ stations: [{ id: "tests", label: "a label that is far too long" }] },
			{ stations: [{ id: "tests", label: "" }] },
			{ stations: [{ id: "tests", prompt: "x".repeat(2001) }] },
			{ stations: [{ id: "tests", enabled: "no" }] },
			{ stations: Array.from({ length: 65 }, (_, i) => ({ id: `s${i}`, prompt: "x" })) },
		]) {
			const result = load(bad)
			expect(result.stations).toEqual([...DEFAULT_STATIONS])
			expect(result.pairPrompt).toBe(DEFAULT_PAIR_PROMPT)
			expect(result.warning).toMatch(/^office\.json: .+ — using defaults$/)
		}
	})

	test("files saved by Windows tools load: UTF-8 with a BOM and UTF-16LE", () => {
		const json = JSON.stringify({ stations: [{ id: "tests", label: "ci" }] })
		const bom = join(dir, "bom.json")
		writeFileSync(bom, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(json, "utf8")]))
		const utf16 = join(dir, "utf16.json")
		writeFileSync(utf16, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(json, "utf16le")]))
		for (const path of [bom, utf16]) {
			const result = loadStations(path)
			expect(find(result.stations, "tests")?.label).toBe("ci")
			expect("warning" in result).toBe(false)
		}
	})

	test("a file nothing can read (a directory) warns instead of throwing", () => {
		const path = join(dir, "a-directory")
		mkdirSync(path)
		const result = loadStations(path)
		expect(result.stations).toEqual([...DEFAULT_STATIONS])
		expect(result.warning).toMatch(/^office\.json: .+ — using defaults$/)
	})
})

describe("saveStationToggles", () => {
	const read = (path: string): unknown => JSON.parse(readFileSync(path, "utf8"))
	const savedFile = z.object({ stations: z.array(z.unknown()) })

	test("creates the file and the folders above it when they are missing", () => {
		const path = join(dir, `made-${n++}`, "deeper", "office.json")
		saveStationToggles(path, { lint: false, refactor: true })
		expect(read(path)).toEqual({
			stations: [
				{ id: "lint", enabled: false },
				{ id: "refactor", enabled: true },
			],
		})
		expect(readFileSync(path, "utf8").endsWith("\n")).toBe(true)
	})

	test("keeps every other entry and field of the file as it was", () => {
		const path = put({
			theme: "mine",
			stations: [
				{ id: "tests", prompt: "Run bun run ci.", label: "ci" },
				{ id: "changelog", label: "log", icon: "note", prompt: "Update the changelog." },
				{ id: "pair", prompt: "Pair with {other}." },
				{ id: "review", enabled: false },
			],
			extra: { nested: [1, 2, { three: 3 }] },
		})
		saveStationToggles(path, { changelog: false, review: true, lint: false })
		expect(read(path)).toEqual({
			theme: "mine",
			stations: [
				{ id: "tests", prompt: "Run bun run ci.", label: "ci" },
				{
					id: "changelog",
					label: "log",
					icon: "note",
					prompt: "Update the changelog.",
					enabled: false,
				},
				{ id: "pair", prompt: "Pair with {other}." },
				{ id: "review", enabled: true },
				{ id: "lint", enabled: false },
			],
			extra: { nested: [1, 2, { three: 3 }] },
		})
	})

	test("an id that appears twice has its last entry switched, which is the one that wins", () => {
		const path = put({
			stations: [
				{ id: "tests", enabled: false },
				{ id: "tests", prompt: "Run bun run ci." },
			],
		})
		saveStationToggles(path, { tests: true })
		expect(read(path)).toEqual({
			stations: [
				{ id: "tests", enabled: false },
				{ id: "tests", prompt: "Run bun run ci.", enabled: true },
			],
		})
		expect(find(loadStations(path).stations, "tests")?.prompt).toBe("Run bun run ci.")
	})

	test("what it saves is what the loader shows next time, and toggling back restores the defaults", () => {
		const path = fresh()
		saveStationToggles(path, { tests: false, lint: false, refactor: true, door: false })
		expect(ids(loadStations(path).stations)).toEqual([
			"board",
			"coffee",
			"megaphone",
			"ship",
			"review",
			"docs",
			"plan",
			"summary",
			"refactor",
		])
		saveStationToggles(path, { tests: true, lint: true, refactor: false, door: true })
		expect(ids(loadStations(path).stations)).toEqual(DEFAULT_IDS)
		// one entry per station, however often it is switched
		expect(savedFile.parse(read(path)).stations).toHaveLength(4)
	})

	test("a custom station of the user's can be switched off and on again", () => {
		const path = put({ stations: [{ id: "changelog", prompt: "Update the changelog." }] })
		saveStationToggles(path, { changelog: false })
		expect(find(loadStations(path).stations, "changelog")).toBeUndefined()
		saveStationToggles(path, { changelog: true })
		expect(find(loadStations(path).stations, "changelog")?.prompt).toBe("Update the changelog.")
	})

	test("a file it cannot make sense of is left exactly as it was, and the call throws", () => {
		for (const text of ["{ nope", "[]", "42", '{ "stations": "tests" }', '{ "stations": {} }']) {
			const path = put(text)
			expect(() => saveStationToggles(path, { lint: false })).toThrow(/left as it is/)
			expect(readFileSync(path, "utf8")).toBe(text)
		}
	})

	test("a file the loader would turn down is left as it was too, with the reason", () => {
		for (const [bad, reason] of [
			[{ stations: [{ label: "no id" }] }, /stations\.0\.id/],
			[
				{ stations: [{ id: "tests", label: "a label that is far too long" }] },
				/stations\.0\.label/,
			],
			[{ stations: [{ id: "tests", icon: "unicorn" }] }, /stations\.0\.icon/],
			[{ stations: ["stray"] }, /stations\.0/],
		] as const) {
			const path = put(bad)
			const before = readFileSync(path, "utf8")
			expect(() => saveStationToggles(path, { lint: false })).toThrow(reason)
			expect(() => saveStationToggles(path, { lint: false })).toThrow(/left as it is/)
			expect(readFileSync(path, "utf8")).toBe(before)
		}
	})

	test("a file may hold sixty-four entries, and one more than that is not saved", () => {
		const entries = Array.from({ length: 64 }, (_, i) => ({ id: `mine${i}`, prompt: "Do it." }))
		const path = put({ stations: entries })
		const before = readFileSync(path, "utf8")
		// a station with an entry already is switched in place
		saveStationToggles(path, { mine3: false })
		expect(savedFile.parse(read(path)).stations).toHaveLength(64)
		expect(find(loadStations(path).stations, "mine3")).toBeUndefined()
		expect(loadStations(path).warning).toBeUndefined()
		// one that has none would make 65: the loader would turn that file down
		const full = put({ stations: entries })
		expect(() => saveStationToggles(full, { lint: false })).toThrow(/left as it is/)
		expect(readFileSync(full, "utf8")).toBe(before)
	})

	test("a file of twenty-five entries, past the old limit, still takes toggles", () => {
		const path = put({
			stations: Array.from({ length: 25 }, (_, i) => ({ id: `mine${i}`, prompt: "Do it." })),
		})
		saveStationToggles(path, { lint: false, refactor: true })
		expect(savedFile.parse(read(path)).stations).toHaveLength(27)
		const loaded = loadStations(path)
		expect(loaded.warning).toBeUndefined()
		expect(find(loaded.stations, "refactor")).toBeDefined()
		expect(find(loaded.stations, "lint")).toBeUndefined()
	})

	test("an empty file counts as no file", () => {
		const path = put("  \n")
		saveStationToggles(path, { lint: false })
		expect(read(path)).toEqual({ stations: [{ id: "lint", enabled: false }] })
	})

	test("a file that cannot be read at all (a directory) throws", () => {
		const path = join(dir, `dir-${n++}`)
		mkdirSync(path)
		expect(() => saveStationToggles(path, { lint: false })).toThrow()
	})

	test("files saved by Windows tools are read, and written back as plain UTF-8", () => {
		const json = JSON.stringify({ stations: [{ id: "tests", label: "ci" }] })
		const bom = join(dir, `bom-${n++}.json`)
		writeFileSync(bom, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(json, "utf8")]))
		const utf16 = join(dir, `utf16-${n++}.json`)
		writeFileSync(utf16, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(json, "utf16le")]))
		for (const path of [bom, utf16]) {
			saveStationToggles(path, { lint: false })
			expect(readFileSync(path)[0]).toBe(0x7b)
			expect(read(path)).toEqual({
				stations: [
					{ id: "tests", label: "ci" },
					{ id: "lint", enabled: false },
				],
			})
		}
	})

	test("the write goes through a temp file that is gone afterwards", () => {
		const folder = join(dir, `folder-${n++}`)
		mkdirSync(folder)
		const path = join(folder, "office.json")
		saveStationToggles(path, { lint: false })
		saveStationToggles(path, { lint: true })
		saveStationToggles(path, { docs: false })
		expect(readdirSync(folder)).toEqual(["office.json"])
		const bad = join(folder, "broken.json")
		writeFileSync(bad, "{")
		expect(() => saveStationToggles(bad, { lint: false })).toThrow()
		expect(readdirSync(folder).sort()).toEqual(["broken.json", "office.json"])
	})
})

describe("fillPrompt", () => {
	test("replaces every {name} and {other}", () => {
		expect(
			fillPrompt("{name} and {other}; {name} again", { name: "castor", other: "pollux" }),
		).toBe("castor and pollux; castor again")
	})

	test("leaves {other} alone when there is nobody else", () => {
		expect(fillPrompt("{name} asks {other}", { name: "castor" })).toBe("castor asks {other}")
	})

	test("inserts names literally, even ones that look like replacement patterns", () => {
		expect(fillPrompt("hi {name}", { name: "$&-{other}" })).toBe("hi $&-{other}")
		expect(fillPrompt("{name}/{other}", { name: "{other}", other: "x" })).toBe("{other}/x")
	})

	test("leaves other braces and plain text untouched", () => {
		expect(fillPrompt("{ name } {names} {} {nam}", { name: "a", other: "b" })).toBe(
			"{ name } {names} {} {nam}",
		)
	})
})
