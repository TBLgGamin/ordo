<p align="center">
  <img src="docs/media/ordo-hero.png" alt="ordo: Your terminal, in formation." width="100%">
</p>

<p align="center">
  <strong>Your terminal, in formation.</strong>
</p>

<p align="center">
  <a href="https://ordo.wena.one"><strong>Website</strong></a>
  &middot;
  <a href="#quick-start">Install</a>
  &middot;
  <a href="https://ordo.wena.one/docs">Documentation</a>
  &middot;
  <a href="https://github.com/TBLgGamin/ordo/issues">Issues</a>
</p>

<p align="center">
  <a href="https://github.com/TBLgGamin/ordo/actions/workflows/ci.yml"><img src="https://github.com/TBLgGamin/ordo/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="MIT license"></a>
  <img src="https://img.shields.io/badge/bun-%E2%89%A51.3.14-blue" alt="Bun 1.3.14 or newer">
  <img src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-blue" alt="Windows, macOS and Linux">
</p>

---

ordo is a tiling terminal multiplexer for Windows, macOS and Linux. Instead of hiding shells in tabs and splits, it opens each one as a real terminal window and tiles them around a command center, for example *four agent panes called scout, forge, sentry and relay arranged around the session launcher*. When a pane runs an AI agent CLI, ordo wires it in over MCP so the agents can find each other, send messages, read output and spawn more panes. Press `o` and the command center turns into a pixel-art office where every agent works at its own desk: you see who is thinking, editing, running tests or waiting for you, and you hand out work by dragging a character onto a station.

Shells live in a background daemon, not in the windows. Close a window and its shell keeps running; reboot and the session comes back with its scrollback, working directories and foreground programs. Everything runs locally: session titles come from a small on-device model and nothing leaves your machine.

## Table of contents

- [Features](#features)
- [Quick start](#quick-start)
- [Usage](#usage)
- [Configuration](#configuration)
- [How it works](#how-it-works)
- [Development](#development)
- [Contributing](#contributing)
- [Security](#security)
- [Acknowledgements](#acknowledgements)
- [License](#license)

## Features

- **Real tiled windows.** Panes are terminal windows of your own terminal emulator, tiled in columns and strips around the command center. Nothing overlaps.
- **The formation follows you.** Drag or resize the command center, even onto another monitor, and every pane re-tiles around it. The command center stops growing before a pane would get too narrow to use.
- **The office.** A live pixel-art view of the session: each coding agent walks in, sets up its desk and works there, heads to the board when it plans and to the tests rack when it runs tests, and calls you over when it needs an answer. Drop a character on a station to send it a prompt, interrupt it or end it.
- **Persistent sessions.** Closing a window detaches it; the shell keeps running in the daemon until you reattach.
- **Warm and cold restore.** Reopen a live session with each pane's exact screen, or rebuild one after a reboot from saved terminal state: the same history, directory and command line, with Claude Code and other agents resuming their own conversation.
- **Agent orchestration.** Claude Code, Codex, Gemini CLI, Copilot, Cursor, Goose, Amp, Kilo Code, Qwen Code, OpenCode and Droid get ordo's MCP tools automatically, with no setup.
- **Scriptable.** Everything the launcher does is also a plain subcommand, with tab completion for PowerShell, bash and zsh.
- **Local titles.** A 350M-parameter model running on your machine names each session after what you are doing. No API calls.

## Quick start

### Prerequisites

- Git and [Bun](https://bun.sh) 1.3.14 or newer (the installer installs or updates Bun when needed)
- **Windows 11** with Windows Terminal (`wt.exe`)
- **macOS 13+**. Terminal.app and iTerm2 tile without extra setup; kitty, WezTerm, Alacritty and Ghostty need Accessibility permission (System Settings → Privacy & Security → Accessibility)
- **Linux** on an **X11** session with a terminal emulator (kitty, WezTerm, Alacritty, GNOME Terminal, Konsole, xterm, …). On Wayland, ordo cannot position other windows, so panes open untiled; run under XWayland to tile

ordo detects your terminal automatically; set `ORDO_TERMINAL` to force one.

### Installation

```powershell
# Windows (PowerShell)
irm https://raw.githubusercontent.com/TBLgGamin/ordo/main/scripts/install.ps1 | iex
```

```sh
# macOS / Linux
curl -fsSL https://raw.githubusercontent.com/TBLgGamin/ordo/main/scripts/install.sh | bash
```

Then type `ordo`. The launcher opens in a new terminal window, where you can start a fresh session, restore saved work and spawn panes.

To uninstall, run the matching script. Pass `-KeepData` (Windows) or `--keep-data` (macOS/Linux) to keep saved sessions and local model files.

```powershell
irm https://raw.githubusercontent.com/TBLgGamin/ordo/main/scripts/uninstall.ps1 | iex
```

```sh
curl -fsSL https://raw.githubusercontent.com/TBLgGamin/ordo/main/scripts/uninstall.sh | bash
```

## Usage

### Launcher

The command center shows the pixel `ordo` mark, your saved sessions with their panes and what each agent is doing, and the activity log: panes spawned and tiled, sessions restored, and the messages agents send each other. The header names the open session and switches between the `activity` and `office` views. Keys are listed along the bottom: `n` new, `a` add pane, `↑`/`↓` select a session, `↵` open it, `c` close, `r` rename, `d` delete, `o` office, `v` verbose, `q` quit.

<p align="center">
  <img src="apps/web/public/product/launcher-cli.png" alt="ordo's command center with the sessions list and activity log" width="100%">
</p>

### Office

Press `o` in an open session and the command center turns into a pixel-art office. Every pane with a coding agent in it gets a character: it walks in through the door, sets up its own desk (there are no empty desks on the floor) and gets to work. The label under each desk names the agent and what it is doing (`thinking`, `editing`, `running`, `reading`, `searching`, `planning`, ...), and an agent that waits for your answer reads `needs you` and raises a bubble. Agents also move around by themselves: to the todo board while they plan, to the red phone (`ask`) while they wait for you, to `tests`, `save` or `review` while they run tests, commit or review, and to the mug (`pause`) after 45 s of idling. `o` or `Esc` goes back to the activity log.

<p align="center">
  <img src="apps/web/public/product/office.png" alt="ordo's office view: agents at their desks, one writing on the board, one at the tests rack and one calling for an answer" width="100%">
</p>

Stations are small tiles along the walls, each with a label and, for the first nine, a number key. Drag a character onto one and it walks over and uses it (sips from the mug, lifts the phone, reads the book, sweeps with the broom) while the tile reacts. What the station does with its pane:

| Drop it on | What happens |
| --- | --- |
| Outside the room, or the door (`dismiss`) | Asks before ending the pane's shell for good |
| The mug (`pause`) | Interrupts the agent with Ctrl+C |
| The red phone (`ask`) | Lets you type a prompt for the agent |
| Any other station (`tests`, `save`, `lint`, ...) | Sends that station's prompt to the agent's CLI |
| Another character's desk | Tells the agent to sync with that neighbour over ordo's tools |

Plain shells don't show up in the office; a character appears once a coding agent runs in its pane and walks out of the door when the agent quits. A double click on a character brings its terminal window to the front, and a click on the wall's todo board lists every agent's tasks.

The keyboard does the same: `←`/`→` select a character, `↵` focuses its window, `1`-`9` send it to a station, `p` prompts it, `i` interrupts it, `x` dismisses it, `b` shows the todo board, `s` opens the station picker, `a` adds a pane.

#### Station library

ordo ships sixteen stations: the door, the mug and the phone from the table above, and thirteen that send a prompt. Eleven are on from the start. Switch any of them on or off from inside the office, no file editing needed:

| Station | Asks the agent to | On |
| --- | --- | --- |
| `todos` | write or update its task list and report it with ordo's `set_status` | yes |
| `tests` | run the project's tests and fix failures until they pass | yes |
| `save` | commit its finished work (no push) | yes |
| `review` | review its own uncommitted changes | yes |
| `lint` | run the linter and formatter and fix everything they report | yes |
| `docs` | update the documentation for its changes | yes |
| `plan` | write a short step-by-step plan, then carry on | yes |
| `summary` | summarize what is done, what is in progress and what is left | yes |
| `fix` | find and fix the root cause of the failure it last hit | no |
| `refactor` | simplify what it just wrote without changing behaviour | no |
| `explain` | explain what it changed and why | no |
| `open PR` (id `pr`) | push a branch and open a pull request | no |
| `deps` | check for outdated or vulnerable dependencies and update them safely | no |

Press `s` in the office to open the **station picker**. Every station, the door, the board, the mug and the phone included, is listed with `[x]` or `[ ]`, its label, its icon and the first line of its prompt. `↑`/`↓` move, `Space` or `↵` switch the one under the cursor on or off, a click on a row does the same, and `Esc` or `s` closes it. The room lays itself out again at once, and the choice is saved to `office.json`. The window decides how many stations fit; the picker marks one that is on but has no room, and the first nine tiles in the room (the board first) get the keys `1`-`9`.

<p align="center">
  <img src="apps/web/public/product/office-stations.png" alt="The station picker open over ordo's office, listing every station with its on/off box, icon and prompt" width="100%">
</p>

#### office.json

Stations and their prompts live in `office.json` in ordo's data directory (`%APPDATA%\ordo\office.json` on Windows, see [Configuration](#configuration) for the other systems). The picker writes its choices there as `{ "id": ..., "enabled": ... }` entries and keeps everything else in the file as it was; you can edit it by hand too. An entry changes a library station by `id` (`door`, `board`, `coffee`, `tests`, `megaphone`, `ship`, `review`, `lint`, `docs`, `plan`, `summary`, `fix`, `refactor`, `explain`, `pr`, `deps`, and `pair` for the desk-to-desk prompt) or, with a `prompt`, adds a station of your own:

```json
{
  "stations": [
    { "id": "tests", "prompt": "Run bun run ci and fix every failure." },
    { "id": "refactor", "enabled": true },
    { "id": "changelog", "label": "log", "icon": "note", "prompt": "Update the changelog for your changes." },
    { "id": "review", "enabled": false }
  ]
}
```

Entries may set `label` (up to 12 characters; the library keeps to 8, since tiles are small), `icon`, `prompt` and `enabled`; `{name}` and `{other}` in a prompt stand for the dropped agent and the desk's owner. `enabled` switches a station of the library or of your own on or off; an entry that gives a library station its own `prompt` defines it, so it is on unless it says `"enabled": false`. `icon` is one of `door`, `coffee`, `megaphone`, `board`, `tests`, `review`, `ship`, `note`, `book`, `bug`, `rocket`, `wrench`, `chat`, `star`, `broom`, `bulb`, `map`, `mail`, `box` or `scroll`. `door`, `coffee` and `megaphone` only take `label` and `enabled`, and `pair` only `prompt` and `enabled`. A broken file is reported in the log and the defaults are used; the picker leaves a file it cannot read as it is, warns, and keeps the change for that visit only.

### Command line

```sh
ordo new                                          # start a fresh session
ordo spawn --agent claude --name legatus          # open an agent pane
ordo send legatus "inspect apps/cli/src/core and report back"
ordo read legatus --lines 80                      # read a pane without focusing it
ordo broadcast "wrap up and leave a short status" # message every pane
ordo sessions                                     # list saved sessions
ordo restore centurion-optio                      # reopen one
```

| Command | What it does |
| --- | --- |
| `ordo` | Open the launcher. |
| `ordo new` | Start a fresh session immediately. |
| `ordo restore <id>` | Reopen a saved session. |
| `ordo sessions` | List saved sessions. |
| `ordo delete <id>` | Delete a saved session. |
| `ordo agents` | List panes in the active session. |
| `ordo spawn` | Open a shell or agent pane. |
| `ordo send <pane> <text...>` | Send a message to a pane. |
| `ordo read <pane>` | Read recent pane output. |
| `ordo broadcast <text...>` | Send one message to every pane. |
| `ordo status` | Read or set pane status. |
| `ordo interrupt <pane>` | Send Ctrl-C to a pane. |
| `ordo completion [shell]` | Print shell completion setup. |
| `ordo help` | Show short CLI help. |

Every command, option and example is documented at [ordo.wena.one/docs](https://ordo.wena.one/docs).

### Agents

`ordo spawn --agent <name>` accepts `claude`, `codex`, `gemini`, `opencode`, `copilot`, `qwen`, `cursor-agent`, `goose`, `amp`, `droid`, `kilo` and `kilocode`. Inside a pane, an agent gets these MCP tools:

| Tool | What it does |
| --- | --- |
| `list_agents`, `session_info` | Discover peers and the session. |
| `send_message`, `broadcast` | Type a message into one pane or every pane. |
| `read_pane` | Read a pane's recent output as plain text. |
| `wait_for_reply`, `wait_for_event` | Block until a reply, a status change or a pane event arrives. |
| `interrupt` | Send Ctrl-C to a peer. |
| `spawn_pane`, `close_pane` | Add or remove panes in the formation. |
| `set_status` | Publish a short status shown in the command center. |
| `run_command` | Run a one-shot headless command. |

<p align="center">
  <img src="apps/web/public/product/agent-communication.png" alt="Three Claude Code agent panes tiled around ordo's command center, coordinating through ordo's agent tools" width="100%">
</p>

## Configuration

ordo is configured through environment variables.

| Variable | Default | Purpose |
| --- | --- | --- |
| `ORDO_SESSION` | detected | Session used by CLI commands; set automatically inside panes |
| `ORDO_SHELL` | `pwsh` on Windows, `$SHELL` elsewhere | Shell launched in panes |
| `ORDO_TERMINAL` | auto-detected | Force a specific terminal emulator |
| `ORDO_RESTORE_PROGRAMS` | built-in list | Programs whose exact command line is re-run on cold restore |
| `ORDO_SCROLLBACK` | `2000` | Lines of history the daemon keeps per pane, for reattach and restore |
| `ORDO_CENTER_W`, `ORDO_CENTER_H` | `0.48`, `0.5` | Command center size as a fraction of the monitor |
| `ORDO_GAP` | `2` | Pixel gap between tiled windows |
| `ORDO_COLOR` | `tab` | Pane colouring: `tab`, `bg`, `both` or `off` |
| `ORDO_MIN_W`, `ORDO_MIN_H` | `390`, `101` on Windows | Narrowest and shortest tile a pane gets; the command center stops growing before a pane would go below it. On Windows, widths under Windows Terminal's own minimum (478) are forced |
| `ORDO_SNAP_FOLLOW` | on | Set to `0` to stop the session folding into the region when you snap the command center with the OS |
| `ORDO_SELECT_COLOR` | `#d6c9f9` | Border and title bar colour of the focused pane |
| `ORDO_TITLE` | on | Set to `0` to disable local title generation |
| `ORDO_TITLE_MODEL` | Supra-Title 350M (GGUF) | Local or Hugging Face GGUF model for titles |
| `ORDO_MODELS_DIR` | `<data>/models` | Where local models are cached |
| `ORDO_DATA_DIR` | per OS, see below | Sessions, daemon state and models root |

Data lives under `%APPDATA%\ordo` (Windows), `~/Library/Application Support/ordo` (macOS) and `$XDG_DATA_HOME/ordo` or `~/.local/share/ordo` (Linux).

## How it works

ordo splits the job in two. A detached daemon owns every shell, and windows are only views onto it. The command center is itself a terminal window that asks the daemon for panes, opens one terminal window per pane and tiles them around itself with the operating system's window APIs.

```mermaid
flowchart LR
    subgraph Daemon["Daemon (outlives every window)"]
        D[ordo daemon<br/>127.0.0.1 + token] --> P[Panes:<br/>shells on Bun PTY]
        P --> C[Terminal state snapshot<br/>and cwd per pane]
    end
    subgraph Windows["Your desktop"]
        CC[Command center<br/>launcher + orchestrator] --> W[One terminal window<br/>per pane, tiled]
        A[Agent CLI in a pane] --> M[ordo mcp<br/>stdio tools]
    end
    CC <--> D
    W <--> P
    M <--> D
    C -.-> T[Local title model]
    T -.-> CC
```

- **Daemon.** Started on demand and detached from the terminal. It listens on loopback with a random per-start token and runs each pane's shell on Bun's built-in PTY. A headless xterm per pane holds the real terminal state: a reattached window gets that exact screen, and a snapshot of it is written to disk every few seconds for cold restore. Errors go to `daemon.log` in the data directory.
- **Windows and tiling.** Windows Terminal plus Win32 window APIs on Windows, AppleScript for Terminal.app and iTerm2 on macOS, and Xlib on Linux X11. Pane windows are thin clients that pipe input and output to the daemon.
- **Restore.** A warm restore reattaches windows to still-running shells. A cold restore starts a fresh shell in the saved directory, shows the saved history above a `restored` line, and re-runs the exact command line the pane was running if its program is on the restore whitelist. Shell integration (PowerShell, bash, zsh, fish) reports each command line; agents resume their conversation (`claude --resume <id>` through a `SessionStart` hook, `--continue` or the agent's equivalent otherwise). If the daemon dies, the command center starts a new one and restores the session the same way.
- **Agents.** At every command center start, ordo registers `ordo mcp` in the config of each agent CLI it finds (`~/.claude.json`, `~/.codex/config.toml` and others). Tools are scoped to the caller's own session.
- **Names and titles.** Sessions and panes get Roman ranks such as `centurion-optio` as stable ids. A 350M-parameter GGUF model, run in-process through node-llama-cpp, writes the human title from recent pane output.
- **Office.** Once a second the command center works out what each agent is doing from the pane's foreground program, the agent's own session transcript where its hook reported one, and the last screen of the pane (a question waiting for you, a todo list, a spinner). The office is drawn inside the terminal with half-block characters, two pixels per cell stacked vertically, with names, verbs and station labels as real text on top.

<p align="center">
  <img src="apps/web/public/product/session-restore.png" alt="ordo's command center right after restoring a session: each pane reopened in its window and the agents reporting in" width="100%">
</p>

## Development

```sh
git clone https://github.com/TBLgGamin/ordo.git
cd ordo
bun install
bun run setup:hooks          # optional pre-commit checks
bun run dev                  # CLI in watch mode
bun run --cwd apps/web dev   # website
```

| Check | Command |
| --- | --- |
| Lint | `bun run lint` |
| Types | `bun run typecheck` |
| Tests | `bun run test` |
| Everything CI runs | `bun run ci` |

CI runs lint, typecheck and tests on Windows, macOS and Linux, builds the website, and runs an X11 tiling test under Xvfb on every push and pull request.

```text
apps/
  cli/      ordo CLI, daemon, MCP server, per-OS terminal and window integration
  web/      Astro website (ordo.wena.one)
scripts/    install and uninstall scripts for Windows and POSIX
```

Platform-specific code lives under `apps/cli/src/platform/{win32,darwin,linux}` behind a shared interface in `apps/cli/src/platform/types.ts`.

## Contributing

Issues and pull requests are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) for the setup, checks and conventions before opening a PR, and the [Code of Conduct](CODE_OF_CONDUCT.md).

## Security

Report vulnerabilities privately, as described in [SECURITY.md](SECURITY.md).

## Acknowledgements

- [Bun](https://bun.sh) for the runtime, PTY and FFI.
- [OpenTUI](https://github.com/sst/opentui) for the command center interface.
- [xterm.js](https://xtermjs.org) headless terminal for screen reconstruction on restore.
- [Model Context Protocol](https://modelcontextprotocol.io) TypeScript SDK for the agent tools.
- [node-llama-cpp](https://node-llama-cpp.withcat.ai) and [Liquid AI's LFM2](https://www.liquid.ai) for local session titles.

## License

ordo is released under the [MIT License](LICENSE).
