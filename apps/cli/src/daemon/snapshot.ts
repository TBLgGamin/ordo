/**
 * On-disk terminal-state snapshots, one per pane: what a cold restore seeds the
 * new shell's screen from. The daemon writes them (throttled) while a pane
 * lives and deletes them when the pane is gone for good.
 */

import { mkdirSync, readFileSync, renameSync, rmSync } from "node:fs"
import { writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { scrollbackDir, seedPath, snapshotPath } from "../core/session"

export interface ScreenSnapshot {
	v: 1
	cols: number
	rows: number
	/** VT text that reproduces the pane's history when printed into a terminal of the same size. */
	data: string
}

/** Windows briefly locks a file another process just touched (antivirus, indexer): retry the rename. */
async function retry<T>(fn: () => T, attempts = 5, delayMs = 40): Promise<T> {
	for (let i = 0; ; i++) {
		try {
			return fn()
		} catch (e) {
			if (i >= attempts - 1) throw e
			await Bun.sleep(delayMs)
		}
	}
}

/** Synchronous on purpose: it runs once, before the pane's shell is spawned. */
export function readSnapshot(path: string): ScreenSnapshot | null {
	let parsed: unknown
	try {
		parsed = JSON.parse(readFileSync(path, "utf8"))
	} catch {
		return null
	}
	if (typeof parsed !== "object" || parsed === null) return null
	const snap = parsed as Record<string, unknown>
	if (snap.v !== 1) return null
	const { cols, rows, data } = snap
	if (typeof cols !== "number" || !Number.isInteger(cols) || cols < 1) return null
	if (typeof rows !== "number" || !Number.isInteger(rows) || rows < 1) return null
	if (typeof data !== "string") return null
	return { v: 1, cols, rows, data }
}

/** Atomic: a crash mid-write leaves the previous snapshot intact. */
export async function writeSnapshot(path: string, snap: ScreenSnapshot): Promise<void> {
	mkdirSync(dirname(path), { recursive: true })
	const tmp = `${path}.tmp`
	await writeFile(tmp, JSON.stringify(snap))
	try {
		await retry(() => renameSync(tmp, path))
	} catch (err) {
		rmSync(tmp, { force: true })
		throw err
	}
}

function removeAll(files: readonly string[]): void {
	for (const file of files) {
		try {
			rmSync(file, { force: true })
		} catch {}
	}
}

/** The raw-capture files an older ordo wrote (`<pane>.log`); never read any more. */
function legacyCaptureFiles(session: string, pane: string): string[] {
	const log = join(scrollbackDir(session), `${pane}.log`)
	return [log, `${log}.tmp`]
}

export function removeLegacyCapture(session: string, pane: string): void {
	removeAll(legacyCaptureFiles(session, pane))
}

/** Everything a pane leaves on disk: its snapshot, its seed file and any legacy capture. */
export function removePaneFiles(session: string, pane: string): void {
	const snap = snapshotPath(session, pane)
	removeAll([snap, `${snap}.tmp`, seedPath(session, pane), ...legacyCaptureFiles(session, pane)])
}
