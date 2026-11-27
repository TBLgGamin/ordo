import { describe, expect, test } from "bun:test"
import {
	agentResume,
	isSimpleCommand,
	programOf,
	relaunchCommand,
	tokenize,
	unquote,
} from "../src/core/relaunch"

const allow = new Set(["vim", "ssh", "python", "claude", "codex", "less"])
const ID = "0a1b2c3d-1111-2222-3333-444455556666"
const session = { agent: "claude", id: ID }

describe("relaunchCommand", () => {
	test("re-runs the exact whitelisted command line", () => {
		expect(relaunchCommand({ running: "vim src/a.ts" }, allow)).toBe("vim src/a.ts")
	})

	test("refuses chained commands", () => {
		expect(relaunchCommand({ running: "vim a && rm b" }, allow)).toBeUndefined()
	})

	test("a non-whitelisted running line does not fall back to a bare foreground program", () => {
		expect(relaunchCommand({ running: "git log", foreground: "less" }, allow)).toBeUndefined()
	})

	test("no integration: bare foreground program", () => {
		expect(relaunchCommand({ foreground: "vim" }, allow)).toBe("vim")
	})

	test("claude resumes the pane's own conversation and drops the initial prompt", () => {
		expect(
			relaunchCommand(
				{ running: 'claude --model opus "fix the bug"', agentSession: session },
				allow,
			),
		).toBe(`claude --model opus --resume ${ID}`)
	})

	test("claude replaces an older --resume instead of duplicating it", () => {
		expect(
			relaunchCommand(
				{ running: "claude --resume old-id-12345 --model opus", agentSession: session },
				allow,
			),
		).toBe(`claude --model opus --resume ${ID}`)
	})

	test("claude without a reported session continues the latest conversation", () => {
		expect(relaunchCommand({ running: "claude" }, allow)).toBe("claude --continue")
	})

	test("a fresh claude session has nothing to resume", () => {
		expect(relaunchCommand({ running: "claude", agentSession: session, fresh: true }, allow)).toBe(
			"claude",
		)
	})

	test("an unsafe session id is ignored", () => {
		expect(
			relaunchCommand(
				{ running: "claude", agentSession: { agent: "claude", id: "x; rm -rf ." } },
				allow,
			),
		).toBe("claude --continue")
	})

	test("codex uses the resume subcommand and keeps leading flags", () => {
		expect(relaunchCommand({ running: "codex --model gpt-5" }, allow)).toBe("codex resume --last")
		expect(relaunchCommand({ running: "codex --search" }, allow)).toBe(
			"codex resume --last --search",
		)
	})

	test("a wrapper command falls back to the foreground agent", () => {
		expect(relaunchCommand({ running: "npx claude", foreground: "claude" }, allow)).toBe(
			"claude --continue",
		)
	})

	test("an agent already resuming is left alone", () => {
		expect(relaunchCommand({ running: "claude --continue" }, allow)).toBe("claude --continue")
		expect(relaunchCommand({ running: "codex resume abc" }, allow)).toBe("codex resume abc")
	})

	test("empty or unknown input yields nothing", () => {
		expect(relaunchCommand({}, allow)).toBeUndefined()
		expect(relaunchCommand({ running: "   " }, allow)).toBeUndefined()
		expect(relaunchCommand({ foreground: "notepad" }, allow)).toBeUndefined()
	})
})

describe("parsing helpers", () => {
	test("tokenize keeps quoted text inside one token", () => {
		expect(tokenize(`a "b c" 'd e'  f`)).toEqual(["a", '"b c"', "'d e'", "f"])
	})

	test("unquote drops delimiters", () => {
		expect(unquote('"b c"')).toBe("b c")
		expect(unquote(`--x="y z"`)).toBe("--x=y z")
	})

	test("programOf strips path, extension, case and the call operator", () => {
		expect(programOf("vim a")).toBe("vim")
		expect(programOf('& "C:\\Program Files\\Claude\\Claude.EXE" --x')).toBe("claude")
		expect(programOf("/usr/bin/python3 -i")).toBe("python3")
		expect(programOf("")).toBeUndefined()
	})

	test("isSimpleCommand rejects chaining, pipes, redirects and substitution", () => {
		expect(isSimpleCommand("vim a.ts")).toBe(true)
		expect(isSimpleCommand('& "C:\\x y\\vim.exe" a')).toBe(true)
		expect(isSimpleCommand('claude "a; b | c"')).toBe(true)
		for (const bad of ["a; b", "a | b", "a && b", "a > f", "a < f", "a `b`", "a $(b)", "a\nb"]) {
			expect(isSimpleCommand(bad)).toBe(false)
		}
	})

	test("agentResume keeps an explicit pwsh call operator", () => {
		expect(agentResume("& claude --model opus", { agent: "claude", id: ID })).toBe(
			`& claude --model opus --resume ${ID}`,
		)
	})
})
