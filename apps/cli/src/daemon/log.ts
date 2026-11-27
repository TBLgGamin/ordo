/**
 * The daemon runs windowless, so its console output goes nowhere. Route it to
 * `daemon.log` in the ordo data dir (one rotation at 1 MiB) so a crash or a
 * swallowed error leaves a trace.
 */

import { appendFileSync, renameSync, statSync } from "node:fs"
import { join } from "node:path"
import { format } from "node:util"
import { ordoDir } from "../core/session"

const MAX_LOG_BYTES = 1024 * 1024

export function installDaemonLog(): void {
	const file = join(ordoDir(), "daemon.log")
	try {
		if (statSync(file).size > MAX_LOG_BYTES) renameSync(file, `${file}.1`)
	} catch {}
	const write = (...args: unknown[]): void => {
		try {
			appendFileSync(file, `${new Date().toISOString()} ${format(...args)}\n`)
		} catch {}
	}
	console.error = write
	console.warn = write
	console.log = write
}
