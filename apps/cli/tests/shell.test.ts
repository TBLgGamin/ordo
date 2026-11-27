import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
	ensureFile,
	PWSH_INTEGRATION,
	paneShellLaunch,
	runShellArgv,
	runShellSyntaxName,
	shellKind,
} from "../src/platform/shell"

describe("shellKind", () => {
	test("classifies common shells by basename", () => {
		expect(shellKind("pwsh")).toBe("pwsh")
		expect(shellKind("C:\\Program Files\\PowerShell\\7\\pwsh.exe")).toBe("pwsh")
		expect(shellKind("powershell.exe")).toBe("pwsh")
		expect(shellKind("/bin/bash")).toBe("bash")
		expect(shellKind("/usr/bin/zsh")).toBe("zsh")
		expect(shellKind("/opt/homebrew/bin/fish")).toBe("fish")
		expect(shellKind("/bin/sh")).toBe("other")
	})
})

describe("runShellArgv / runShellSyntaxName", () => {
	test("matches the host platform", () => {
		const argv = runShellArgv("echo hi")
		if (process.platform === "win32") {
			expect(argv).toContain("-Command")
			expect(argv.at(-1)).toBe("echo hi")
			expect(runShellSyntaxName()).toBe("PowerShell")
		} else {
			expect(argv).toEqual(["/bin/sh", "-c", "echo hi"])
			expect(runShellSyntaxName()).toBe("POSIX sh")
		}
	})
})

describe("paneShellLaunch", () => {
	let tmp: string
	let prevDataDir: string | undefined

	beforeAll(() => {
		prevDataDir = process.env.ORDO_DATA_DIR
		tmp = mkdtempSync(join(tmpdir(), "ordo-shell-"))
		process.env.ORDO_DATA_DIR = join(tmp, "ordo")
	})

	afterAll(() => {
		if (prevDataDir === undefined) delete process.env.ORDO_DATA_DIR
		else process.env.ORDO_DATA_DIR = prevDataDir
		rmSync(tmp, { recursive: true, force: true })
	})

	test("PowerShell runs the integration script and nothing else without a seed", () => {
		const { args } = paneShellLaunch("powershell")
		expect(args.slice(0, 3)).toEqual(["-NoLogo", "-NoExit", "-Command"])
		expect(args[3]).toBe(PWSH_INTEGRATION)
	})

	test("PowerShell prints the seed file first, with a quote in its path doubled", () => {
		const { args } = paneShellLaunch("powershell", { seedFile: "C:\\it's\\p.seed" })
		const command = args[3] ?? ""
		expect(
			command.startsWith(
				"try{$Host.UI.Write([IO.File]::ReadAllText('C:\\it''s\\p.seed'))}catch{}; ",
			),
		).toBe(true)
		expect(command.endsWith(PWSH_INTEGRATION)).toBe(true)
		expect(command).toContain("]633;E;")
	})

	test("the PowerShell integration reports cwd, prompt, command line and command start", () => {
		expect(PWSH_INTEGRATION).toContain("]9;9;")
		expect(PWSH_INTEGRATION).toContain("]133;A")
		expect(PWSH_INTEGRATION).toContain("]633;E;")
		expect(PWSH_INTEGRATION).toContain("]133;C")
		// Control bytes, ';' and '\' are escaped so the line survives as one OSC parameter.
		expect(PWSH_INTEGRATION).toContain("'[\\x00-\\x1f\\\\;]'")
	})

	test("bash gets an rc file that reports prompt and command, refreshed when stale", () => {
		const launch = paneShellLaunch("/bin/bash")
		expect(launch.args[0]).toBe("--rcfile")
		const rc = launch.args[1] ?? ""
		const text = readFileSync(rc, "utf8")
		expect(text).toContain("133;A")
		expect(text).toContain("633;E;")
		expect(text).toContain("__ordo_preexec")

		writeFileSync(rc, "# written by an older ordo")
		paneShellLaunch("/bin/bash")
		expect(readFileSync(rc, "utf8")).toBe(text)
	})

	test("zsh gets a ZDOTDIR with preexec and precmd hooks, refreshed when stale", () => {
		const launch = paneShellLaunch("/usr/bin/zsh")
		const rc = join(launch.env?.ZDOTDIR ?? "", ".zshrc")
		const text = readFileSync(rc, "utf8")
		expect(text).toContain("preexec_functions+=(__ordo_preexec)")
		expect(text).toContain("precmd_functions+=(__ordo_precmd)")

		writeFileSync(rc, "")
		paneShellLaunch("/usr/bin/zsh")
		expect(readFileSync(rc, "utf8")).toBe(text)
	})

	test("fish gets the integration on its command line", () => {
		const { args } = paneShellLaunch("/usr/bin/fish")
		expect(args.slice(0, 2)).toEqual(["-i", "-C"])
		expect(args[2]).toContain("--on-event fish_prompt")
		expect(args[2]).toContain("--on-event fish_preexec")
		expect(args[2]).toContain("--on-variable PWD")
	})

	test("an unknown shell is started plain", () => {
		expect(paneShellLaunch("/bin/sh").args).toEqual([])
	})
})

describe("ensureFile", () => {
	test("creates a missing file, rewrites a different one and keeps an identical one", () => {
		const dir = mkdtempSync(join(tmpdir(), "ordo-ensure-"))
		try {
			const path = join(dir, "rc")
			ensureFile(path, "one")
			expect(readFileSync(path, "utf8")).toBe("one")
			ensureFile(path, "two")
			expect(readFileSync(path, "utf8")).toBe("two")
			ensureFile(path, "two")
			expect(readFileSync(path, "utf8")).toBe("two")
		} finally {
			rmSync(dir, { recursive: true, force: true })
		}
	})

	test("does not throw when the file cannot be written", () => {
		expect(() => ensureFile(join(tmpdir(), "ordo-no-such-dir", "deeper", "rc"), "x")).not.toThrow()
	})
})
