import { spawn } from "node:child_process"
import { powershellExe } from "./shell"

/** Double every `'` so the value stays inside a PowerShell single-quoted literal. */
const psQuote = (s: string) => s.replace(/'/g, "''")

export async function spawnDetachedDaemon(
	bunExe: string,
	daemonPath: string,
	cwd: string,
): Promise<void> {
	if (process.platform === "win32") {
		// `-ArgumentList` is ONE string with the script path in double quotes: the
		// array form is joined with plain spaces and would split an install path
		// that contains one (C:\Users\First Last\…). `-WorkingDirectory` keeps the
		// daemon from pinning whatever directory ordo was first started from.
		const ps = `Start-Process -FilePath '${psQuote(bunExe)}' -ArgumentList 'run "${psQuote(daemonPath)}"' -WindowStyle Hidden -WorkingDirectory '${psQuote(cwd)}'`
		const proc = Bun.spawn([powershellExe(), "-NoProfile", "-Command", ps], {
			stdin: "ignore",
			stdout: "ignore",
			stderr: "ignore",
		})
		await proc.exited
		return
	}
	const child = spawn(bunExe, ["run", daemonPath], { detached: true, stdio: "ignore", cwd })
	child.unref()
}
