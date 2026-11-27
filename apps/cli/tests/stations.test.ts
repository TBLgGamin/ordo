import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
	DEFAULT_PAIR_PROMPT,
	DEFAULT_STATIONS,
	fillPrompt,
	ICON_NAMES,
	loadStations,
} from "../src/cli/office/stations"

let dir: string
let n = 0

beforeAll(() => {
	dir = mkdtempSync(join(tmpdir(), "ordo-stations-"))
})

afterAll(() => {
	rmSync(dir, { recursive: true, force: true })
})

/** Write `content` (JSON text, or a value to serialize) as a fresh office.json and load it. */
function load(content: unknown) {
	const path = join(dir, `office-${n++}.json`)
	writeFileSync(path, typeof content === "string" ? content : JSON.stringify(content))
	return loadStations(path)
}

const ids = (stations: readonly { id: string }[]) => stations.map((s) => s.id)
const find = <T extends { id: string }>(stations: readonly T[], id: string): T | undefined =>
	stations.find((s) => s.id === id)

describe("defaults", () => {
	test("start with the door, the board and five tiles, in the documented order", () => {
		expect(ids(DEFAULT_STATIONS)).toEqual([
			"door",
			"board",
			"coffee",
			"tests",
			"megaphone",
			"ship",
			"review",
		])
		expect(DEFAULT_STATIONS.map((s) => s.label)).toEqual([
			"dismiss",
			"todos",
			"pause",
			"run tests",
			"ask",
			"save work",
			"review",
		])
		expect(DEFAULT_STATIONS.map((s) => s.action)).toEqual([
			"dismiss",
			"prompt",
			"interrupt",
			"prompt",
			"ask",
			"prompt",
			"prompt",
		])
	})

	test("every station has a drawable icon, a label that fits under its tile, and prompts where needed", () => {
		for (const s of DEFAULT_STATIONS) {
			expect(ICON_NAMES).toContain(s.icon)
			expect(s.label.length).toBeGreaterThan(0)
			expect(s.label.length).toBeLessThanOrEqual(12)
			if (s.action === "prompt") expect(s.prompt?.length).toBeGreaterThan(0)
			else expect(s.prompt).toBeUndefined()
		}
	})

	test("the pair prompt names both agents", () => {
		expect(DEFAULT_PAIR_PROMPT).toContain("{other}")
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
		expect(ids(off.stations)).toEqual(["door", "coffee", "tests", "megaphone", "ship"])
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
				{ id: "docs", label: "docs", icon: "book", prompt: "Update the docs for your changes." },
				{ id: "documentation-site-links", prompt: "Run the linter." },
			],
		})
		expect(ids(result.stations)).toEqual([
			...ids(DEFAULT_STATIONS),
			"docs",
			"documentation-site-links",
		])
		expect(find(result.stations, "docs")).toEqual({
			id: "docs",
			label: "docs",
			icon: "book",
			action: "prompt",
			prompt: "Update the docs for your changes.",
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
				{ id: "docs", label: "docs" },
				{ id: "tests", label: "ci" },
			],
		})
		expect(find(result.stations, "docs")).toBeUndefined()
		expect(find(result.stations, "tests")?.label).toBe("ci")
		expect(result.warning).toBe('office.json: station "docs" needs a prompt')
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
			{ stations: Array.from({ length: 25 }, (_, i) => ({ id: `s${i}`, prompt: "x" })) },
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
