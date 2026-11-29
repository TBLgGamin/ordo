/**
 * Central configuration for the orchestrator scaffold.
 *
 * Everything that the hub, the wt.exe wrapper and the agents need to agree on
 * lives here so there is a single source of truth.
 */

import { join, resolve } from "node:path"
import { parseHex } from "./colors"
import { ordoBaseDir } from "./paths"

/** Absolute path to this `src` directory (works regardless of cwd). */
export const SRC_DIR = resolve(import.meta.dir, "..")

/** Project root (parent of `src`). Used as the cwd for the app's own window. */
export const PROJECT_DIR = resolve(SRC_DIR, "..")

/** Absolute path to this entry point — re-run to relaunch the app in a new window. */
export const ENTRY_PATH = resolve(SRC_DIR, "index.ts")

/** Absolute path to the persistent session daemon entry point. */
export const DAEMON_PATH = resolve(SRC_DIR, "daemon", "daemon.ts")

/** Absolute path to the thin pane-client entry point that runs inside each pane. */
export const CLIENT_PATH = resolve(SRC_DIR, "daemon", "attachClient.ts")

/** The Bun executable currently running us — reused to launch agents. */
export const BUN_EXE = process.execPath

/** Read `--flag value` from an argv array. Rejects a missing or flag-like value. */
export function parseArgValue(argv: readonly string[], flag: string): string | undefined {
	const i = argv.indexOf(flag)
	if (i < 0) return undefined
	const next = argv[i + 1]
	if (next === undefined || next.startsWith("--")) return undefined
	return next
}

/**
 * Which Windows Terminal window new panes/tabs attach to.
 *
 * - `"0"` / `"last"` → the most-recently-used window (usually the one the app
 *   is running in). This is the default and needs no special launch.
 * - a name (e.g. `"ordo"`) → a specific named window, for rock-solid attachment.
 * - `"new"` / `"-1"` → always a brand new window.
 *
 * Resolution order: ORDO_WT_WINDOW env → `"0"`.
 */
export const WT_WINDOW = process.env.ORDO_WT_WINDOW ?? "0"

/**
 * Programs the agent will re-launch on restore (tmux-resurrect style): if one of
 * these was the foreground program when the session was saved, the restored pane
 * re-runs it fresh from the saved cwd. In-memory state is NOT restored — the
 * program just reopens. Override the list with a space/comma-separated
 * ORDO_RESTORE_PROGRAMS (empty string disables relaunch entirely).
 */
const RESTORE_PROGRAMS_DEFAULT =
	"vim nvim vi nano emacs claude codex kilo kilocode gemini opencode copilot qwen cursor-agent goose amp droid less more top btop htop python python3 node ssh lazygit"

export const AGENT_PROGRAMS: ReadonlySet<string> = new Set([
	"claude",
	"codex",
	"kilo",
	"kilocode",
	"gemini",
	"opencode",
	"copilot",
	"qwen",
	"cursor-agent",
	"goose",
	"amp",
	"droid",
])

/** Parse a space/comma-separated program list into a lowercased, deduped set. */
export function parseProgramList(raw: string): Set<string> {
	return new Set(
		raw
			.split(/[\s,]+/)
			.map((s) => s.trim().toLowerCase())
			.filter(Boolean),
	)
}

export const RESTORE_PROGRAMS: ReadonlySet<string> = parseProgramList(
	process.env.ORDO_RESTORE_PROGRAMS ?? RESTORE_PROGRAMS_DEFAULT,
)

/**
 * How many lines of scrollback the daemon's terminal model keeps per pane. It
 * bounds what a re-attached window can scroll back to and what a cold restore
 * brings back (~3 MB per pane at 120 columns). Override with ORDO_SCROLLBACK.
 */
export const SCROLLBACK_LINES = numEnv("ORDO_SCROLLBACK", 2000, 0, 50000)

/** Delay (ms) between typing a peer message and pressing Enter, so TUI input boxes settle. */
export const SEND_ENTER_DELAY_MS = numEnv("ORDO_SEND_ENTER_DELAY", 150, 0, 5000)

/** Parse a finite numeric value, clamped to [min, max], falling back to `def`. */
export function parseNumEnv(
	raw: string | undefined,
	def: number,
	min = -Infinity,
	max = Infinity,
): number {
	if (raw === undefined) return def
	const v = raw.trim()
	if (v === "") return def
	const n = Number(v)
	if (!Number.isFinite(n)) return def
	return Math.min(max, Math.max(min, n))
}

/** Read a finite numeric env var, clamped to [min, max], falling back to `def`. */
function numEnv(name: string, def: number, min = -Infinity, max = Infinity): number {
	return parseNumEnv(process.env[name], def, min, max)
}

/**
 * Size of the fixed center window, as a fraction of the monitor work area.
 * The center is resized + centered to this on startup. Override with
 * ORDO_CENTER_W / ORDO_CENTER_H (0..1).
 */
// The command window is now a roomy sessions browser — wide and tall. Width is
// capped in layout.centerWindow so each side column stays ≥ MIN_WIN_W (the
// terminal's own minimum by default); on a typical 1080p screen 0.48 leaves the
// side columns ~500px each.
export const CENTER_W_FRAC = numEnv("ORDO_CENTER_W", 0.48, 0.1, 0.9)
export const CENTER_H_FRAC = numEnv("ORDO_CENTER_H", 0.5, 0.1, 0.95)

/** Pixel gap between tiled windows (and around the center). Override with ORDO_GAP. */
export const TILE_GAP = numEnv("ORDO_GAP", 2, 0, 64)

/**
 * The smallest window the terminal accepts, in the units ordo sees (ordo is
 * DPI-unaware on Windows, so these are physical px divided by the display scale).
 *
 * Measured on Windows Terminal 1.25 at 125% scale: 598x126 physical px, i.e.
 * 478x101 here; the visible frame is 16 physical px narrower (8px invisible
 * resize border on each side). The limit is hard-coded in WT, not derived from
 * the tabs: `IslandWindow::minimumWidth` is a fixed 460 DIP of client area, snapped
 * to the cell grid, plus the frame; the tab count, titles, tab colour and focus
 * mode all leave it unchanged. A manual edge drag (WM_SIZING) and SetWindowPos
 * (WM_GETMINMAXINFO) clamp to the same numbers, and a too-small request is grown
 * back keeping the window's top-left corner.
 */
export const TERMINAL_MIN_W = process.platform === "win32" ? 478 : 200
export const TERMINAL_MIN_H = process.platform === "win32" ? 101 : 60

/**
 * The narrowest tile ordo gives a satellite (override with ORDO_MIN_W); the layout
 * holds the center back (at startup, on every resize and when a pane is added) so
 * populated side columns stay ≥ this.
 *
 * On Windows the default sits BELOW the terminal's own minimum, trading a little
 * pane width for center width: ordo forces the size (SWP_NOSENDCHANGING skips
 * WT's clamp). WT keeps working, and the tab row keeps its coloured tab and title
 * down to ~382 (here; 478 physical px at 125%), collapsing into scroll arrows only
 * below ~366. 390 stays clear of that with ~36 text columns. Set ORDO_MIN_W=478 to
 * keep panes at the terminal's own minimum (~45 columns).
 */
export const MIN_WIN_W = numEnv(
	"ORDO_MIN_W",
	process.platform === "win32" ? 390 : TERMINAL_MIN_W,
	100,
	2000,
)

/**
 * The same limit for height (override with ORDO_MIN_H): a populated top/bottom
 * strip must leave room for this much per tile, else its tiles would spill over
 * the center. Heights are never forced below the terminal's minimum (WT clamps
 * them), so lowering this only lets strips overlap the center.
 */
export const MIN_WIN_H = numEnv("ORDO_MIN_H", TERMINAL_MIN_H, 40, 2000)

// macOS positions windows by shelling out to osascript (~100ms/call), which is far
// too slow for 60Hz tweening or a 120ms follow poll, so its defaults are calmer:
// no animation and a slower, cheaper watcher. Windows/Linux keep the snappy values.
const IS_DARWIN = process.platform === "darwin"

/** Slide/resize animation duration in ms when tiles rearrange. 0 = instant. */
export const ANIM_MS = numEnv("ORDO_ANIM_MS", IS_DARWIN ? 0 : 180, 0, 2000)

export const ANIM_FRAME_MS = numEnv("ORDO_ANIM_FRAME_MS", 16, 4, 50)

export const RESIZE_DEBOUNCE_MS = numEnv("ORDO_RESIZE_DEBOUNCE", 100, 0, 1000)

export const CENTER_IDLE_POLL_MS = numEnv("ORDO_CENTER_IDLE_POLL", IS_DARWIN ? 500 : 120, 30, 2000)

export const CENTER_FOLLOW_MS = numEnv("ORDO_CENTER_FOLLOW", IS_DARWIN ? 150 : 16, 4, 500)

export const CENTER_SETTLE_MS = numEnv("ORDO_CENTER_SETTLE", 150, 30, 1000)

/**
 * Follow OS-native snapping of the command center: when the user snaps the
 * command window (Windows Snap, macOS tiling, GNOME/KDE half-tiling), re-tile
 * the whole session into the snapped region ("session as a snap unit"). Set
 * ORDO_SNAP_FOLLOW=0 to disable and keep ordo owning the full work area.
 */
export const SNAP_FOLLOW = (process.env.ORDO_SNAP_FOLLOW ?? "1") !== "0"

/**
 * Pixel tolerance when classifying the center rect against snap zones. Covers
 * the Win32 invisible DWM resize frame (~7–8px/edge on a snapped window) and
 * macOS tiling margins. Bump it if a compositor leaves a larger tiling gap.
 */
export const SNAP_TOL_PX = numEnv("ORDO_SNAP_TOL", 16, 0, 200)

/** Highlight color for the focused pane/window (border + title bar). */
const SELECT_COLOR_DEFAULT = "#d6c9f9"
function validHex(raw: string | undefined): string {
	if (raw === undefined) return SELECT_COLOR_DEFAULT
	const trimmed = raw.trim()
	return parseHex(trimmed)
		? trimmed.startsWith("#")
			? trimmed
			: `#${trimmed}`
		: SELECT_COLOR_DEFAULT
}
export const SELECT_BORDER_COLOR = validHex(process.env.ORDO_SELECT_COLOR)

/**
 * How each satellite window is colored to make it distinct:
 *  - `tab`  : colored tab strip / title bar via `--tabColor`
 *  - `bg`   : subtle whole-window background tint via an OSC 11 escape
 *  - `both` : tab color + background tint
 *  - `off`  : no coloring
 * Override with ORDO_COLOR.
 */
export type ColorMode = "tab" | "bg" | "both" | "off"
const colorEnv = process.env.ORDO_COLOR
export const COLOR_MODE: ColorMode =
	colorEnv === "tab" || colorEnv === "bg" || colorEnv === "both" || colorEnv === "off"
		? colorEnv
		: "tab"

// ---------------------------------------------------------------------------
// Session-title model (src/app/title.ts) — generates a human title from recent pane
// activity using a tiny local GGUF model via node-llama-cpp.
// ---------------------------------------------------------------------------

/** Where the title model GGUF is cached/downloaded. Override with ORDO_MODELS_DIR. */
export const MODELS_DIR = process.env.ORDO_MODELS_DIR ?? join(ordoBaseDir(), "models")

/**
 * The GGUF model used to title sessions — SupraLabs' Supra-Title-350M (LFM2),
 * a tiny model trained specifically to write short conversation titles. Override
 * with ORDO_TITLE_MODEL (any node-llama-cpp model URI or local path).
 */
export const TITLE_MODEL_URI =
	process.env.ORDO_TITLE_MODEL ??
	"hf:SupraLabs/Supra-Title-350M-exp-GGUF/LiquidAI_LFM2.5-350M-Base_1781204855.Q4_K_M.gguf"

/** Title generation is on by default; set ORDO_TITLE=0 to disable it entirely. */
export const TITLE_ENABLED = (process.env.ORDO_TITLE ?? "1") !== "0"

/** Debounce (ms) after pane activity settles before regenerating the title. */
export const TITLE_DEBOUNCE_MS = numEnv("ORDO_TITLE_DEBOUNCE", 15000, 1000, 600000)

/**
 * Delay (ms) before a session's very first title — short, so a fresh session
 * gets a real name quickly instead of sitting on its id for a full debounce.
 */
export const TITLE_FIRST_DELAY_MS = numEnv("ORDO_TITLE_FIRST_DELAY", 3000, 250, 600000)

/**
 * Ceiling (ms) on how long continuous activity can postpone a retitle. The
 * trailing debounce resets on every new command; without this cap a busy
 * session would never retitle until it went completely quiet.
 */
export const TITLE_MAX_WAIT_MS = numEnv("ORDO_TITLE_MAX_WAIT", 60000, 5000, 3600000)

/**
 * Max bytes the daemon buffers toward a single (slow) attach client before it
 * gives up and drops that client — a backpressure safety valve so one wedged pane
 * window can't grow the daemon's memory without bound.
 */
export const CLIENT_OVERFLOW_BYTES = 4 * 1024 * 1024
