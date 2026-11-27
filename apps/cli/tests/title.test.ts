import { describe, expect, test } from "bun:test"
import { cleanCaptureLines, gatherActivity, stripPromptPrefix } from "../src/app/title"

describe("stripPromptPrefix", () => {
	test("strips PowerShell prompts", () => {
		expect(stripPromptPrefix("PS X:\\github\\ordo\\apps\\cli> bun test")).toBe("bun test")
		expect(stripPromptPrefix("PS> git status")).toBe("git status")
	})

	test("strips cmd.exe prompts", () => {
		expect(stripPromptPrefix("C:\\Users\\wajva>dir /b")).toBe("dir /b")
		expect(stripPromptPrefix("X:\\github\\ordo> git log")).toBe("git log")
	})

	test("strips bash/zsh user@host prompts", () => {
		expect(stripPromptPrefix("wajva@devbox:~/github/ordo$ make build")).toBe("make build")
		expect(stripPromptPrefix("root@ci:/srv# systemctl status ordo")).toBe("systemctl status ordo")
		expect(stripPromptPrefix("wajva@mac:~/src% ls -la")).toBe("ls -la")
	})

	test("strips venv and minimal prompts", () => {
		expect(stripPromptPrefix("(venv) $ pytest -x")).toBe("pytest -x")
		expect(stripPromptPrefix("❯ cargo check")).toBe("cargo check")
		expect(stripPromptPrefix("$ npm run dev")).toBe("npm run dev")
	})

	test("leaves plain output alone", () => {
		expect(stripPromptPrefix("12 pass, 0 fail")).toBe("12 pass, 0 fail")
		expect(stripPromptPrefix("git@github.com: Permission denied")).toBe(
			"git@github.com: Permission denied",
		)
		expect(stripPromptPrefix("error TS2345: wrong type")).toBe("error TS2345: wrong type")
	})
})

describe("cleanCaptureLines", () => {
	test("drops prompt-only lines (the idle-shell redraw noise)", () => {
		const text = [
			"PS X:\\github\\ordo\\apps\\cli> bun test",
			"12 pass, 0 fail",
			"PS X:\\github\\ordo\\apps\\cli>",
			"PS X:\\github\\ordo\\apps\\cli>",
			"PS X:\\github\\ordo\\apps\\cli>",
		].join("\n")
		expect(cleanCaptureLines(text)).toEqual(["bun test", "12 pass, 0 fail"])
	})

	test("drops decoration-only lines and blanks", () => {
		const text = "────────────\n\n   \n│ │\n=== done ==="
		expect(cleanCaptureLines(text)).toEqual(["=== done ==="])
	})

	test("collapses consecutive duplicate lines (spinner/TUI redraws)", () => {
		const text = "Compiling...\nCompiling...\nCompiling...\nFinished in 2s"
		expect(cleanCaptureLines(text)).toEqual(["Compiling...", "Finished in 2s"])
	})

	test("drops the restore separator", () => {
		const text = "before\n──────── restored ────────\nafter"
		expect(cleanCaptureLines(text)).toEqual(["before", "after"])
	})

	test("mixed cross-platform session keeps only signal", () => {
		const text = [
			"wajva@devbox:~/ordo$ git pull",
			"Already up to date.",
			"wajva@devbox:~/ordo$",
			"wajva@devbox:~/ordo$",
			"C:\\Users\\wajva>echo hi",
			"hi",
			"C:\\Users\\wajva>",
		].join("\n")
		expect(cleanCaptureLines(text)).toEqual(["git pull", "Already up to date.", "echo hi", "hi"])
	})
})

describe("gatherActivity", () => {
	test("a chatty pane cannot push quieter panes out of the prompt", () => {
		const noisy = Array.from({ length: 200 }, (_, i) => `build step ${i} ${"x".repeat(300)}`)
		const prompt =
			gatherActivity([
				{ id: "scout", text: "git status\nnothing to commit" },
				{ id: "forge", text: noisy.join("\n") },
				{ id: "relay", text: "bun test\n366 pass, 0 fail" },
			]) ?? ""
		expect(prompt.length).toBeLessThanOrEqual(32_000)
		expect(prompt).toContain("scout:\ngit status\nnothing to commit")
		expect(prompt).toContain("relay:\nbun test\n366 pass, 0 fail")
		// the noisy pane keeps its newest lines, not its oldest
		expect(prompt).toContain("build step 199")
		expect(prompt).not.toContain("build step 0 ")
	})

	test("cleans each pane's screen text: prompts stripped, restore banner dropped", () => {
		const text = [
			"PS C:\\repo> git status",
			"nothing to commit",
			"──────── restored ────────",
			"PS C:\\repo>",
		].join("\n")
		expect(gatherActivity([{ id: "scout", text }])).toBe("scout:\ngit status\nnothing to commit")
	})

	test("returns null when no pane has activity", () => {
		expect(gatherActivity([{ id: "nobody", text: "" }])).toBeNull()
		expect(gatherActivity([])).toBeNull()
	})
})
