# AgentDeck

[![CI](https://github.com/Luzhaotian/agentdeck/actions/workflows/ci.yml/badge.svg)](https://github.com/Luzhaotian/agentdeck/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-4bd6a8.svg)](LICENSE)

**English** · [简体中文](README.md)

A command deck for coding agents — one window to run Claude Code, Codex, Cursor Agent, Qoder and OpenCode, switch models mid-conversation, and review every change before it lands. Runs on **macOS, Windows and Linux**.

> Status: early prototype, but the core loop is real. Prompts stream from a live CLI agent (Claude Code) through the Bun sidecar, sessions and messages persist in SQLite, stops actually kill the child process, one conversation can pull in another agent's history as a handoff summary, the `变更` tab reads the real working tree from git, and any session can run in its own git worktree on an `agentdeck/run-*` branch. Approval requests from ACP agents become a card you answer mid-turn, the ACP adapters for Qoder and OpenCode are in, and the CLI backends still run behind a single 自动批准 switch.

## Screenshots

![Sessions grouped by the executors actually installed on this machine](docs/session.png)

The sidebar is a probe result, not a list: the installed CLIs with their real versions, a yellow **未登录** badge plus a disabled `+` for a CLI that is installed but logged out, and a greyed "未检测到" row for the rest. The footer shows the live host and the number of detected executors.

![Real git changes for the workspace the agent runs in](docs/changes.png)

![Clicking a file opens the actual unified patch](docs/patch.png)

The `变更` tab runs `git status` / `git diff` in the sidecar's workspace: branch, ahead/behind, per-file additions and deletions, and a click-through colored patch.

## Stack

- **Shell**: Tauri 2 (Rust) — native macOS vibrancy (`NSVisualEffectMaterial::UnderWindowBackground`) and Windows Mica/Acrylic, falling back to the plain glass CSS on Linux
- **UI**: React 19 + TypeScript + Vite 6 + Tailwind CSS v4, hand-rolled glass components, lucide icons
- **Daemon**: Bun HTTP + WebSocket sidecar (`daemon/src/index.ts`), token-authenticated on 127.0.0.1
- **Targets**: macOS 13+ (arm64/x64), Windows 10+ (x64, NSIS), Linux (x64, deb/AppImage)

## Architecture

```
React UI
  │  invoke("daemon_info")  → { port, token }     (Tauri command)
  │  ws://127.0.0.1:<port>/ws?token=…             (streaming)
  ▼
agentd (Bun sidecar, spawned by the Rust shell)
  │  spawns a CLI agent, parses stream-json
  ▼
claude -p … --output-format stream-json --include-partial-messages
cursor-agent -p … --output-format stream-json --stream-partial-output
```

- The Rust shell (`src-tauri/src/lib.rs`) starts the sidecar with `AGENTD_PORT=0`, reads the first stdout line for `{ port, token }`, exposes it through the `daemon_info` command, and kills the child on exit.
- The sidecar watches its parent pid and exits if it gets reparented, so dev rebuilds do not leak orphaned processes.
- `src/lib/daemon.ts` opens one short-lived WebSocket per prompt; chunks are appended to the assistant message in `src/App.tsx`.
- The sidecar inherits `AGENTD_CWD` from the shell (`workspace_root()` in `src-tauri/src/lib.rs` walks up to the nearest `package.json`), so agents edit this repo rather than `src-tauri/`.

## Sessions, handoff and cancellation

- **Persistence.** `bun:sqlite` keeps one JSON snapshot (`snapshot` table, row id 1) at `~/Library/Application Support/AgentDeck/agentdeck.db`; override with `AGENTD_DB`. The UI hydrates on boot, then debounces a `save` every 700 ms, so a restart restores sessions, messages and handoff links. Delete the file to start from an empty deck (there is no seed data any more).
- **Grouped sidebar.** Sessions are grouped under their agent (Claude Code, Codex, Cursor Agent, Qoder, OpenCode) with a count and a per-agent `+`; collapsed mode keeps a badge and a plus per agent. Within a group, sessions are separated by 今天 / 昨天 / 更早, computed from each session's `updatedAt`; the first message becomes the session title.
- **Handoff.** `交接` (⇧⌘H) opens `src/components/HandoffDialog.tsx`. Import attaches another session's transcript to the current one (`session.handoffs`); switching to another agent clones the messages into a new session and marks it `inheritedFrom`. Both end up in `buildPrompt()` (`src/lib/context.ts`): recent transcript capped at 14k chars, each handoff summary capped at 2.6k, so every turn re-sends the relevant context instead of relying on the CLI's memory. The handoff summary is read from that other session's own transcript; the active session is sent as history only, and the current request appears once.
- **Cancel.** The stop button sends `{type:"cancel"}` over the socket; the sidecar `SIGTERM`s the child, `SIGKILL`s it 2.5 s later, answers `done{cancelled:true}`, and the UI appends `已停止这一轮执行。` while keeping the partial answer.
- **Quota guard.** If an agent reports a quota/auth failure, the UI shows a banner with a handoff CTA instead of silently dying.

## Real git changes in the `变更` tab

- The sidecar answers two requests against the workspace it runs in: `{type:"git",cwd?}` → `git-state` and `{type:"git-diff",cwd?,path}` → `git-diff`. HTTP twins `GET /git` and `GET /git/diff?path=` exist for curl debugging, but the WebView uses the socket because a `fetch` from `localhost:1420` to `127.0.0.1:<port>` is cross-origin.
- `gitState()` runs `rev-parse --show-toplevel`, `rev-list --left-right --count @{upstream}...HEAD` (ahead/behind), `git diff --numstat HEAD` (line counts) and `git status --porcelain=v1 -z --untracked-files=all`. Untracked files show as `A` with their real line count; the list is capped at 1000 files (`AGENTD_MAX_FILES` overrides), and the composer footer counts the same set.
- `gitDiff()` returns `git diff HEAD -- <path>` for tracked files and `git diff --no-index /dev/null <path>` for new ones, truncated at 80k chars.
- The pane (first block of `src/components/ContextPanel.tsx`) shows branch, `N 个文件 · +x −y`, ↑ahead/↓behind, one row per file, and on click the colored unified patch. The composer footer now reads the same source instead of the old hardcoded `2 files changed`.
- Click handlers are ordinary `onClick`; synthetic pointer clicks coming from automation sometimes miss inside the scrolling pane, so tests drive the rows through the accessibility tree (`AXButton "M src/App.tsx +19 −2"`).
- Freshness: the app polls `git-state` every 15s while the session is idle to keep the composer footer honest, and the open pane re-reads every 8s so a turn that just wrote files shows up without pressing refresh. When the tree is clean the pane hides the `0 个文件` summary and says so explicitly.

## Isolated worktrees

A session can be pinched off into its own git worktree so a risky turn never touches the branch you are sitting on.

- The composer's branch button (between 交接 and 自动批准) toggles it. Enabling calls `{type:"worktree-create",cwd}` → the sidecar runs `git rev-parse --show-toplevel`, then `git worktree add -b agentdeck/run-<YYYYMMDD-HHMMSS> <path> HEAD`. The session stores `{path, branch}`, and every later prompt runs with that `cwd` — the `meta` event reports it, so the UI and the `变更` pane both follow the worktree, not the main checkout.
- **Worktrees live outside the repository**: `~/Library/Application Support/AgentDeck/worktrees/<repo>-run-…` (`appDataDir()`). Putting them under `<repo>/.agentdeck` looked tidier but the Vite dev server watched the new `index.html`/`tsconfig.json` and forced a full page reload, which reset React state and lost the just-created worktree. `vite.config.ts` also ignores `**/.agentdeck/**` for the same reason.
- **Clean-tree guard.** Disabling calls `{type:"worktree-remove"}`; the sidecar refuses while `git status --porcelain` in that worktree is non-empty, answering `工作树里还有 N 个未提交的改动（…）。先提交或丢弃，再退出隔离。` so a click can never silently drop an agent's work. Once the tree is clean it runs `worktree remove --force`, `worktree prune` and `branch -D`.
- Verified end to end: a prompt told the agent to write a file, the file appeared only inside the worktree, the session survived a restart still pointing at it, exit was refused while dirty and succeeded after committing.

## Approvals

There are two different situations, and only one of them can be answered while a turn is running.

### ACP agents: a real per-request approval

ACP agents send `session/request_permission` in the middle of a turn, which is a request/response pair — the agent parks until it is answered. The daemon forwards it to the window as a `permission` event and blocks; the window shows an approval card above the composer with the options the agent offered (`允许 / allow_once`, `拒绝 / reject_once` …), and the answer goes back over a separate short socket as `permission-reply`. The streaming socket cannot answer for itself: it is inside the parked turn.

Details that are not obvious from the outside:

- The pending request lives in a daemon-wide map, not on the socket, because the reply arrives on a different connection.
- A reply is routed by the **session id** carried on both the event and the reply, not by the daemon-local request id alone, so two sessions parked at the same time each get their own answer. A reply whose id and session disagree is refused.
- 180s with no answer counts as a refusal, and closing the window refuses everything it owns, so a parked turn can never leak a child process.
- Cancelling a turn while a card is up refuses the request first and then cancels the turn.
- With 自动批准 on, the card never appears: the daemon picks the first `allow_*` option itself.
- Verified against the mock agent both ways: allow → `✓ 已允许：运行 ls -l` … `done(end_turn)`; refuse → `⚠️ 已拒绝：运行 ls -l` … `done(refusal)` (`scripts/approval-probe.ts`).

### CLI backends: one explicit switch

`claude -p` has no channel to answer a permission request mid-turn, so there is nothing to click while a turn is running. The composer therefore has one explicit switch instead:

- **Off (default).** The CLI runs with `--permission-mode acceptEdits`. File edits (the `Write` / `Edit` tools) and read-only Bash (`git log`, `git status`) go through; any mutating command (`git add`, `git commit`, `touch`) is denied, and the agent can only tell the user "提交操作被权限系统拦截了 … 需要你手动批准才能执行". That was measured, not assumed.
- **On (自动批准).** The CLI gets `--dangerously-skip-permissions` for every turn of this app run, so Bash, git and tests actually run. Verified end to end: with the switch on, a turn asking for `touch autoapprove-ok.txt && ls -l autoapprove-ok.txt` returned the real `ls` line (`-rw-r--r--@ 1 luzhaotian staff 0 Dec 3 22:46 autoapprove-ok.txt`) and the file existed on disk.

The switch is deliberately not persisted: a fresh launch is always back to edits-only, because this is the one setting that lets an agent run arbitrary commands, and it should never be inherited silently from a previous window. For ACP agents it doubles as "answer every permission request with allow", which is why the card only shows up when the switch is off.

What is still missing is the same card for the CLI agents: it needs `canUseTool` from the Agent SDK (or a similar hook in Codex) to hand a mid-turn decision back to us.

## ACP agents (Qoder / OpenCode)

`daemon/src/acp.ts` is a small Agent Client Protocol client: JSON-RPC 2.0 over stdio, one object per line.

```
initialize            -> protocolVersion, agentCapabilities, agentInfo
session/new {cwd}     -> sessionId
session/prompt {sessionId, prompt:[{type:"text",text}]} -> {stopReason}
session/update        <- agent_message_chunk / tool_call (streamed into the chat)
session/request_permission <- answered by the window (a card) or by 自动批准
session/cancel        -> stop the turn
```

Because `session/request_permission` is a real request/response, ACP agents are the first place where an approval decision actually reaches the CLI mid-turn: the request becomes a card in the window (see [Approvals](#approvals)), and with 自动批准 on the daemon answers it itself instead.

A daemon turn always starts a fresh agent process and a fresh `session/new`, then sends the composed prompt (session transcript + handoffs + input). That keeps behaviour identical to the CLI adapters, at the cost of not reusing the agent's own session memory yet; `session/load` is the follow-up.

Verified without Qoder/OpenCode installed:

- `scripts/mock-acp-agent.ts` implements just enough of the server side (`session/update` chunks, a permission request, `session/cancel`).
- `bun scripts/acp-selfcheck.ts` drives it through the real client: approval granted → `end_turn` + `权限已允许`; approval refused → `refusal` + `权限被拒绝`.
- `bun scripts/approval-probe.ts` drives the approval bus through a running sidecar: allow, refuse, and two turns parked at once answered by session id (CI runs it on macOS and Linux).
- The sidecar accepts `AGENTD_BIN_<AGENT>` as a test hook (`AGENTD_BIN_OPENCODE=$PWD/scripts/mock-acp`), so the whole app can run an ACP turn even when the CLI is missing.
- Turn-level checks: with 自动批准 on the turn streams chunks and ends `stopReason=end_turn`; with it off it ends `refusal`; cancelling a slow turn returns `done{cancelled:true}` and leaves no agent process behind.

## Layout

```
agentdeck/
├── src/                 React UI (components, glass styles, data.ts agent metadata)
├── src/lib/daemon.ts    WebSocket client for the sidecar
├── daemon/src/index.ts  Bun sidecar: /health + WS prompt stream + CLI adapters
├── src-tauri/           Rust shell, vibrancy, sidecar supervision, bundle config
├── scripts/             build-sidecar.sh, make-icon.py
└── vite.config.ts       dev server on :1420
```

## CI and releases

`.github/workflows/ci.yml` runs on every push to `main` and every PR, in three jobs:

1. **web** — `npm ci`, `npm run build` (`tsc --noEmit` and the Vite bundle) and `npm run typecheck:daemon` (the sidecar's TypeScript checked against `@types/bun` via `tsconfig.daemon.json`), uploading `dist`.
2. **sidecar** — a matrix over `ubuntu-latest`, `macos-latest` and `windows-latest`: compile `daemon/src/index.ts` with Bun for the host, boot it, assert `/health` answers, `/agents` returns the probe list with a bearer token, and returns **401** without one. Then two protocol checks against the mock agent: `bun scripts/acp-selfcheck.ts` (the ACP client's allow/refuse paths) and `bun scripts/approval-probe.ts` (the approval bus, including two turns parked at once and a reply routed by session rather than by a stale id). Boot-and-check lives in a single step on purpose: the sidecar exits as soon as its parent goes away, so it cannot survive into a later step. The mock is wired in with `AGENTD_BIN_OPENCODE=$PWD/scripts/mock-acp`.
3. **rust** — `cargo check --all-targets` on `src-tauri`, matrix over macOS, Windows and Ubuntu 22.04 (with the Qt/WebKitGTK dev packages installed), after building the sidecar Tauri will bundle.

`.github/workflows/release.yml` runs on a `v*` tag and builds four targets — macOS arm64, macOS x64 (cross-compiled from an arm64 runner so it does not wait hours for the last Intel image), Windows x64 (NSIS + MSI) and Linux x64 (deb + AppImage + rpm) — attaching each bundle to the GitHub release. All of them are **unsigned**: macOS needs an Apple Developer ID for Gatekeeper, Windows needs a code-signing certificate for SmartScreen.

On current macOS the Gatekeeper dialog only offers **Done** and **Move to Trash** — there is no Open button. To run an unsigned build:

1. Click **Open Anyway** in System Settings → Privacy & Security (macOS 15+ then asks for your password on that page; clicking again on the dialog does not help);
2. If it is still blocked, run `xattr -dr com.apple.quarantine /Applications/AgentDeck.app`;
3. As a last resort, bypass LaunchServices with `open -a /Applications/AgentDeck.app`.

On Apple Silicon, download the **`aarch64.dmg`**: the `x64.dmg` contains a thin `x86_64` binary that needs Rosetta 2, and without Rosetta the process exits silently with no window. On Windows, "More info → Run anyway".

- **Release notes live in `RELEASE_NOTES.md`.** The workflow renders it through `actions/github-script` (only the `{{tag}}` placeholder is substituted) and passes the result to `tauri-action`, so the notes can be edited like any other file.
- **Pre-release is derived from the tag**: a tag containing a hyphen (`v0.2.2-rc1`, `v0.3.0-beta.2`) is marked *Pre-release*; a plain `v1.2.3` is a normal release. Nothing to change in the workflow to promote a build.

```bash
git tag v0.2.1 && git push origin v0.2.1     # triggers the release job for all four targets
```

## Cross-platform notes

The sidecar and the Rust shell both adapt at runtime instead of assuming POSIX:

- **Sidecar binary name.** `scripts/build-sidecar.sh` maps the host (or an explicit `AGENTD_TARGET`) to a Bun target and writes `src-tauri/binaries/agentd-<triple>` — with `.exe` on Windows. The Rust shell derives the same triple at compile time (`host_triple()` in `src-tauri/src/lib.rs`) and falls back to `agentd[.exe]`.
- **Data directory.** Sessions live in `~/Library/Application Support/AgentDeck/agentdeck.db` on macOS, `%APPDATA%\\AgentDeck` on Windows and `$XDG_DATA_HOME/AgentDeck` (or `~/.local/share/AgentDeck`) on Linux; `AGENTD_DB` overrides all three.
- **Finding CLIs.** A GUI launch inherits a minimal `PATH` on every platform, so `ensurePath()` merges the usual toolchain directories (Homebrew, `~/.local/bin`, `~/.bun/bin`, `%APPDATA%\\npm`, `WindowsApps`, `scoop\\shims`, …) and, on POSIX, asks the login shell for the rest. `Bun.which()` snapshots `PATH` at startup, so every lookup passes the refreshed value explicitly.
- **Windows launchers.** `claude`, `codex` and friends usually ship as `.cmd` shims, which `CreateProcess` cannot start directly; `execArgv()` routes those through `cmd.exe /d /s /c`. The daemon is spawned with `CREATE_NO_WINDOW` so no console flashes on every launch.
- **Chrome.** macOS gets vibrancy, Windows tries Mica and falls back to Acrylic, Linux keeps the CSS glass.

## Run

Prerequisites: Node 22+, Bun 1.3+, Rust (stable). Xcode command line tools are enough.

```bash
npm install
npm run daemon:build   # bun compile -> src-tauri/binaries/agentd-<triple>
npm run tauri dev      # native window
```

Browser-only preview (no sidecar, so no executors are detected and no git state is available):

```bash
npm run dev            # http://localhost:1420
```

Sidecar only, for poking at the protocol:

```bash
npm run daemon:dev     # prints {"event":"listening","port":…,"token":…}
```

Rust, if missing:

```bash
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal
source "$HOME/.cargo/env"
```

## Build

```bash
npm run build          # type-check + vite build
npm run daemon:build   # bun compile -> src-tauri/binaries/agentd-<triple>
npm run tauri build    # .app/.dmg (macOS), .exe/.msi (Windows), .deb/.AppImage (Linux)
```

`src-tauri/binaries/` is gitignored; run `npm run daemon:build` before `tauri build` (the `externalBin` entry expects `binaries/agentd-<triple>`). Cross-compiling the sidecar from another host works too, since Bun can emit other platforms' binaries: `AGENTD_TARGET=x86_64-pc-windows-msvc npm run daemon:build`.

Signing and notarization are configured through `APPLE_SIGNING_IDENTITY`, `APPLE_ID`, `APPLE_PASSWORD` and `APPLE_TEAM_ID`; `src-tauri/Entitlements.plist` already carries the JIT entitlements the Bun sidecar needs.

## Detected executors

The sidebar is not a hardcoded list any more. On boot — and every 60 s — the UI asks the sidecar `{type:"agents"}` (HTTP twin: `GET /agents`, which needs the bearer token), and the sidecar probes the real machine:

- `Bun.which()` resolves each binary (`claude`, `codex`, `cursor-agent`, `qoderclicn`/`qoder`, `opencode`); missing binaries collapse into a greyed "未检测到" row and cannot be used to start a session.
- `<binary> --version` gives the version shown next to each group name (title attribute carries the absolute path).
- A login probe decides whether the executor can actually run: `codex login status` today prints `Not logged in`, so Codex shows a yellow **未登录** badge and its `+` is disabled with the tooltip "Codex 未登录". Cursor deliberately has **no** login probe — `cursor-agent status` can kick off an interactive login and even open a browser.
- Results are cached for 5 s (`detectAgentsCached()`) so polling does not spawn subprocesses on every keystroke.
- `data.ts` keeps only static presentation metadata (names, badges, per-CLI model ids). All the demo sessions and canned messages were deleted, and an upgrade drops any legacy `s1`–`s6` rows a previous build wrote into SQLite.

Adapter failures are translated instead of dumping raw CLI noise: `explainError()` strips the `Reading additional input from stdin...` line and turns auth failures into "Codex 未通过鉴权（401）。先在终端运行对应的 login 命令（如 `codex login`）再试。"

## Backends

| UI agent | Sidecar command | Notes |
| --- | --- | --- |
| Claude Code | `claude -p <text> --output-format stream-json --verbose --include-partial-messages --permission-mode acceptEdits` (or `--dangerously-skip-permissions` when 自动批准 is on) | Works end to end; streams incremental deltas and reports the real model back through `meta` |
| Cursor Agent | `cursor-agent -p <text> --output-format stream-json --stream-partial-output --workspace <cwd>` | Adapter implemented; this account currently reports “No models available” |
| Codex | `codex exec --json --skip-git-repo-check <text>` | Adapter parses `item.completed` / `agent_message`; the CLI is installed here but logged out, so the UI marks it 未登录 and a turn returns the 401 hint |
| Qoder | `qoderclicn --acp` (ACP over stdio) | Real ACP client: handshake, streamed `session/update` chunks, permission requests answered from the 自动批准 switch |
| OpenCode | `opencode acp` (ACP over stdio) | Same ACP client. Neither CLI is installed on this machine, so both are verified against the mock agent in `scripts/mock-acp-agent.ts` |
| API Key 直连 | — | Removed from the sidebar; reserved for a custom provider form (Base URL + key) |

Two gotchas worth knowing:

- The topbar label shows the model the agent reports in its `init` event (`meta`), which is why a session that started as `claude-sonnet-4.5` can display `deepseek-v4-pro` — that is the real model behind the local Claude Code. `--model` is only passed when the reported id exists in the picker's `cliModels` map, so an unknown id simply means "let the CLI decide".
- `Bun.spawn` must pass `stdin: "ignore"`. The sidecar's stdin is the pipe Tauri hands it, so an inherited stdin makes `claude -p` wait for EOF forever and the turn never finishes.

## Roadmap

1. ~~Spawn the sidecar from the shell, random port + per-launch token, stream into the UI.~~
2. ~~Map the model picker to real CLI model ids and show the model reported by the agent's `init` event.~~
3. ~~Real session store (SQLite via `bun:sqlite`) and handoff on turn boundaries.~~
4. ~~Cancel button that kills the child process and keeps the partial answer.~~
5. ~~Git-backed diff/review pane (real `git status`/`git diff`, clickable patch, live composer footer).~~
6. ~~Real executor detection (PATH + version + login probe) instead of a hardcoded sidebar.~~
7. ~~Cross-platform builds: Windows and Linux sidecars, a CI matrix and release artifacts for four targets.~~
8. ~~Per-session git worktrees with a clean-tree guard, created outside the repo so dev tooling cannot reload the window.~~
9. ~~Opt-in 自动批准 switch, so the agent can actually run Bash/git/tests; off by default per app run.~~
10. ~~Approval bus over `session/request_permission`: a card in the window, answered on a second socket, refused on timeout or close.~~ (ACP agents only; the CLI backends still need `canUseTool`.)
11. ~~ACP adapters (`initialize` → `session/new` → `session/prompt`, `session/update` events) for Qoder/OpenCode.~~
12. Sign, notarize, staple, ship a DMG and a Homebrew cask.
