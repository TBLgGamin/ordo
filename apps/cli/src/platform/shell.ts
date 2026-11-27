import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { ordoBaseDir } from "../core/paths"

let powershellExeCache: string | undefined

export function powershellExe(): string {
	if (powershellExeCache === undefined) {
		powershellExeCache = Bun.which("pwsh") ? "pwsh" : "powershell"
	}
	return powershellExeCache
}

function posixDefaultShell(): string {
	const env = process.env.SHELL
	if (env && env.trim() !== "") return env
	if (process.platform === "darwin") return Bun.which("zsh") ?? "/bin/zsh"
	return Bun.which("bash") ?? Bun.which("sh") ?? "/bin/sh"
}

export function defaultShell(): string {
	const override = process.env.ORDO_SHELL
	if (override && override.trim() !== "") return override
	if (process.platform === "win32") return powershellExe()
	return posixDefaultShell()
}

export function runShellArgv(command: string): string[] {
	if (process.platform === "win32") {
		return [powershellExe(), "-NoProfile", "-NonInteractive", "-Command", command]
	}
	return ["/bin/sh", "-c", command]
}

export function runShellSyntaxName(): string {
	return process.platform === "win32" ? "PowerShell" : "POSIX sh"
}

export function defaultCompletionShell(): string {
	if (process.platform === "win32") return "powershell"
	const sh = (process.env.SHELL ?? "").toLowerCase()
	if (sh.includes("zsh")) return "zsh"
	return "bash"
}

export type ShellKind = "pwsh" | "bash" | "zsh" | "fish" | "other"

export function shellKind(shell: string): ShellKind {
	const base = shell.toLowerCase().replace(/\\/g, "/").split("/").pop() ?? shell
	if (/pwsh|powershell/.test(base)) return "pwsh"
	if (base.startsWith("bash")) return "bash"
	if (base.startsWith("zsh")) return "zsh"
	if (base.startsWith("fish")) return "fish"
	return "other"
}

export const isPwsh = (shell: string): boolean => shellKind(shell) === "pwsh"

/*
 * Shell integration. Each script makes the pane's shell report, as OSC sequences,
 * what the daemon needs to know:
 *   OSC 9;9 / OSC 7    the working directory (at every prompt)
 *   OSC 133;A          the prompt is ready
 *   OSC 633;E;<line>   the exact command line about to run, followed by OSC 133;C
 * The command line is escaped so it survives as one OSC parameter: `\` → `\\`,
 * `;` → `\x3b` and control bytes → `\xNN` (undone by `decodeOscText`).
 */

/** PowerShell: wraps `prompt` and PSReadLine's `PSConsoleHostReadLine` (statements joined with `; `). */
export const PWSH_INTEGRATION = [
	"$global:__ordo_prompt=$function:prompt",
	"function global:prompt { try{[Console]::Write([char]27+']9;9;'+$PWD.ProviderPath+[char]7+[char]27+']133;A'+[char]7)}catch{}; & $global:__ordo_prompt }",
	"if(Get-Command PSConsoleHostReadLine -ErrorAction SilentlyContinue){ $global:__ordo_rl=$function:PSConsoleHostReadLine; function global:PSConsoleHostReadLine { $l=& $global:__ordo_rl; if($l -and $l.Trim()){ $x=[regex]::Replace($l,'[\\x00-\\x1f\\\\;]',{param($m) '\\x{0:x2}' -f [int][char]$m.Value}); try{[Console]::Write([char]27+']633;E;'+$x+[char]7+[char]27+']133;C'+[char]7)}catch{} }; $l } }",
].join("; ")

// bash reports the line from PS0 (bash >= 4.4), which runs just before a command executes.
const BASH_RC = `[ -f "$HOME/.bashrc" ] && . "$HOME/.bashrc"
__ordo_esc() { local s=$1; s=\${s//\\\\/\\\\\\\\}; s=\${s//;/\\\\x3b}; s=\${s//$'\\n'/\\\\x0a}; s=\${s//$'\\r'/\\\\x0d}; s=\${s//$'\\e'/\\\\x1b}; s=\${s//$'\\a'/\\\\x07}; printf '%s' "$s"; }
__ordo_precmd() { printf '\\033]7;file://%s%s\\007\\033]133;A\\007' "\${HOSTNAME:-localhost}" "$PWD"; }
__ordo_preexec() { local c; c=$(HISTTIMEFORMAT='' builtin history 1); c=\${c#*[0-9]  }; printf '\\033]633;E;%s\\007\\033]133;C\\007' "$(__ordo_esc "$c")"; }
case ";\${PROMPT_COMMAND};" in *";__ordo_precmd;"*) ;; *) PROMPT_COMMAND="__ordo_precmd\${PROMPT_COMMAND:+;$PROMPT_COMMAND}";; esac
if [ "\${BASH_VERSINFO[0]}" -gt 4 ] || { [ "\${BASH_VERSINFO[0]}" -eq 4 ] && [ "\${BASH_VERSINFO[1]}" -ge 4 ]; }; then PS0='$(__ordo_preexec)'"\${PS0-}"; fi
`

const ZSH_RC = `[ -f "$HOME/.zshrc" ] && source "$HOME/.zshrc"
__ordo_esc() { local s=$1; s=\${s//\\\\/\\\\\\\\}; s=\${s//;/\\\\x3b}; s=\${s//$'\\n'/\\\\x0a}; s=\${s//$'\\r'/\\\\x0d}; s=\${s//$'\\e'/\\\\x1b}; s=\${s//$'\\a'/\\\\x07}; print -rn -- "$s"; }
__ordo_precmd() { printf '\\033]7;file://%s%s\\007\\033]133;A\\007' "\${HOST:-localhost}" "$PWD"; }
__ordo_preexec() { printf '\\033]633;E;%s\\007\\033]133;C\\007' "$(__ordo_esc "$1")"; }
typeset -ga precmd_functions preexec_functions
(( \${precmd_functions[(I)__ordo_precmd]} )) || precmd_functions+=(__ordo_precmd)
(( \${preexec_functions[(I)__ordo_preexec]} )) || preexec_functions+=(__ordo_preexec)
`

const FISH_INIT = [
	"function __ordo_osc7 --on-variable PWD; printf '\\033]7;file://%s%s\\007' (hostname) \"$PWD\"; end",
	"__ordo_osc7",
	"function __ordo_prompt --on-event fish_prompt; printf '\\033]133;A\\007'; end",
	"function __ordo_preexec --on-event fish_preexec; printf '\\033]633;E;%s\\007\\033]133;C\\007' (string replace -a '\\\\' '\\\\\\\\' -- $argv[1] | string replace -a ';' '\\\\x3b' | string join '\\\\x0a'); end",
].join("; ")

function shellrcDir(): string {
	return join(ordoBaseDir(), "shellrc")
}

/** Write `content` unless the file already holds exactly that, so an upgrade refreshes stale rc files. */
export function ensureFile(path: string, content: string): void {
	try {
		if (existsSync(path) && readFileSync(path, "utf8") === content) return
		writeFileSync(path, content)
	} catch {}
}

export interface ShellLaunch {
	args: string[]
	env?: Record<string, string>
}

/**
 * How to start an interactive pane shell with ordo's integration loaded.
 * `seedFile` (PowerShell only) is printed by the shell itself before its first
 * prompt: output the shell prints keeps ConPTY's idea of the screen in sync,
 * unlike text painted into the window behind its back. It goes out through the
 * host's Unicode console API; `[Console]::Out` would squeeze it through the OEM
 * code page and turn every other character into `?`.
 */
export function paneShellLaunch(shell: string, opts: { seedFile?: string } = {}): ShellLaunch {
	const kind = shellKind(shell)
	if (kind === "pwsh") {
		const seed = opts.seedFile
			? `try{$Host.UI.Write([IO.File]::ReadAllText('${opts.seedFile.replaceAll("'", "''")}'))}catch{}; `
			: ""
		return { args: ["-NoLogo", "-NoExit", "-Command", `${seed}${PWSH_INTEGRATION}`] }
	}
	if (kind === "bash") {
		const dir = shellrcDir()
		try {
			mkdirSync(dir, { recursive: true })
		} catch {}
		const rc = join(dir, "bashrc")
		ensureFile(rc, BASH_RC)
		return { args: ["--rcfile", rc, "-i"] }
	}
	if (kind === "zsh") {
		const dir = join(shellrcDir(), "zsh")
		try {
			mkdirSync(dir, { recursive: true })
		} catch {}
		ensureFile(join(dir, ".zshrc"), ZSH_RC)
		return { args: ["-i"], env: { ZDOTDIR: dir } }
	}
	if (kind === "fish") {
		return { args: ["-i", "-C", FISH_INIT] }
	}
	return { args: [] }
}
