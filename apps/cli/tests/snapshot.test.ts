import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { scrollbackDir, seedPath, snapshotPath } from "../src/core/session"
import {
	readSnapshot,
	removeLegacyCapture,
	removePaneFiles,
	writeSnapshot,
} from "../src/daemon/snapshot"

let tmp: string
let prevDataDir: string | undefined

beforeAll(() => {
	prevDataDir = process.env.ORDO_DATA_DIR
	tmp = mkdtempSync(join(tmpdir(), "ordo-snap-"))
	process.env.ORDO_DATA_DIR = join(tmp, "ordo")
})

afterAll(() => {
	if (prevDataDir === undefined) delete process.env.ORDO_DATA_DIR
	else process.env.ORDO_DATA_DIR = prevDataDir
	rmSync(tmp, { recursive: true, force: true })
})

const sample = { v: 1 as const, cols: 120, rows: 30, data: "\x1b[31mred\x1b[0m\r\nPS> " }

describe("snapshot round trip", () => {
	test("write then read returns the same snapshot and leaves no temp file", async () => {
		const path = snapshotPath("legatus", "optio")
		await writeSnapshot(path, sample)
		expect(readSnapshot(path)).toEqual(sample)
		expect(existsSync(`${path}.tmp`)).toBe(false)
	})

	test("a second write replaces the first", async () => {
		const path = snapshotPath("legatus", "decanus")
		await writeSnapshot(path, sample)
		await writeSnapshot(path, { ...sample, data: "newer" })
		expect(readSnapshot(path)?.data).toBe("newer")
	})
})

describe("readSnapshot rejects what it cannot trust", () => {
	const dir = () => {
		mkdirSync(scrollbackDir("bad"), { recursive: true })
		return scrollbackDir("bad")
	}
	const put = (name: string, content: unknown) => {
		const path = join(dir(), name)
		writeFileSync(path, typeof content === "string" ? content : JSON.stringify(content))
		return path
	}

	test("a missing file", () => {
		expect(readSnapshot(join(tmp, "nope.snap"))).toBeNull()
	})

	test("text that is not JSON", () => {
		expect(readSnapshot(put("garbage.snap", "{ not json"))).toBeNull()
		expect(readSnapshot(put("array.snap", "[1,2]"))).toBeNull()
		expect(readSnapshot(put("null.snap", "null"))).toBeNull()
	})

	test("another format version", () => {
		expect(readSnapshot(put("v2.snap", { ...sample, v: 2 }))).toBeNull()
		expect(readSnapshot(put("nov.snap", { cols: 80, rows: 24, data: "" }))).toBeNull()
	})

	test("a size that is not a positive integer", () => {
		expect(readSnapshot(put("c0.snap", { ...sample, cols: 0 }))).toBeNull()
		expect(readSnapshot(put("r0.snap", { ...sample, rows: 0 }))).toBeNull()
		expect(readSnapshot(put("cf.snap", { ...sample, cols: 80.5 }))).toBeNull()
		expect(readSnapshot(put("rs.snap", { ...sample, rows: "24" }))).toBeNull()
	})

	test("data that is not a string", () => {
		expect(readSnapshot(put("d.snap", { ...sample, data: 42 }))).toBeNull()
		expect(readSnapshot(put("dn.snap", { v: 1, cols: 80, rows: 24 }))).toBeNull()
	})

	test("accepts an empty data string", () => {
		expect(readSnapshot(put("empty.snap", { ...sample, data: "" }))?.data).toBe("")
	})
})

describe("pane file cleanup", () => {
	const touch = (path: string) => {
		mkdirSync(scrollbackDir("clean"), { recursive: true })
		writeFileSync(path, "x")
		return path
	}

	test("removePaneFiles deletes the snapshot, seed and legacy capture, and only that pane's", () => {
		const dir = scrollbackDir("clean")
		const mine = [
			touch(snapshotPath("clean", "p")),
			touch(`${snapshotPath("clean", "p")}.tmp`),
			touch(seedPath("clean", "p")),
			touch(join(dir, "p.log")),
			touch(join(dir, "p.log.tmp")),
		]
		const other = touch(snapshotPath("clean", "q"))
		removePaneFiles("clean", "p")
		for (const file of mine) expect(existsSync(file)).toBe(false)
		expect(existsSync(other)).toBe(true)
	})

	test("removeLegacyCapture keeps the snapshot and the seed", () => {
		const dir = scrollbackDir("clean")
		const snap = touch(snapshotPath("clean", "r"))
		const seed = touch(seedPath("clean", "r"))
		const log = touch(join(dir, "r.log"))
		const logTmp = touch(join(dir, "r.log.tmp"))
		removeLegacyCapture("clean", "r")
		expect(existsSync(log)).toBe(false)
		expect(existsSync(logTmp)).toBe(false)
		expect(existsSync(snap)).toBe(true)
		expect(existsSync(seed)).toBe(true)
	})

	test("removing files that are not there is fine", () => {
		expect(() => removePaneFiles("never-existed", "nobody")).not.toThrow()
	})
})
