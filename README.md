# AgentDeck

[![CI](https://github.com/Luzhaotian/agentdeck/actions/workflows/ci.yml/badge.svg)](https://github.com/Luzhaotian/agentdeck/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-4bd6a8.svg)](LICENSE)

A macOS command deck for coding agents — one window to run Claude Code, Codex, Cursor Agent, Qoder and OpenCode, switch models mid-conversation, and review every change before it lands.

> Status: early prototype, but the core loop is real. Prompts stream from a live CLI agent (Claude Code) through the Bun sidecar, sessions and messages persist in SQLite, stops actually kill the child process, one conversation can pull in another agent's history as a handoff summary, and the `变更` tab reads the real working tree from git. Approvals, git worktrees and the ACP adapters (Qoder / OpenCode) are still missing.

## Stack

- **Shell**: Tauri 2 (Rust) with native macOS vibrancy (`NSVisualEffectMaterial::UnderWindowBackground`)
- **UI**: React 19 + TypeScript + Vite 6 + Tailwind CSS v4, hand-rolled glass components, lucide icons
- **Daemon**: Bun HTTP + WebSocket sidecar (`daemon/src/index.ts`), token-authenticated on 127.0.0.1
- **Target**: macOS 13+, Developer ID signed and notarized DMG (not Mac App Store)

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
- **Grouped sidebar.** Sessions are grouped under their agent (Claude Code, Codex, Cursor Agent, Qoder, OpenCode, API Key) with a count and a per-agent `+`; collapsed mode keeps a badge and a plus per agent.
- **Handoff.** `交接` (⇧⌘H) opens `src/components/HandoffDialog.tsx`. Import attaches another session's transcript to the current one (`session.handoffs`); switching to another agent clones the messages into a new session and marks it `inheritedFrom`. Both end up in `buildPrompt()` (`src/lib/context.ts`): recent transcript capped at 14k chars, each handoff summary capped at 2.6k, so every turn re-sends the relevant context instead of relying on the CLI's memory.
- **Cancel.** The stop button sends `{type:"cancel"}` over the socket; the sidecar `SIGTERM`s the child, `SIGKILL`s it 2.5 s later, answers `done{cancelled:true}`, and the UI appends `已停止这一轮执行。` while keeping the partial answer.
- **Quota guard.** If an agent reports a quota/auth failure, the UI shows a banner with a handoff CTA instead of silently dying.

## Real git changes in the `变更` tab

- The sidecar answers two requests against the workspace it runs in: `{type:"git",cwd?}` → `git-state` and `{type:"git-diff",cwd?,path}` → `git-diff`. HTTP twins `GET /git` and `GET /git/diff?path=` exist for curl debugging, but the WebView uses the socket because a `fetch` from `localhost:1420` to `127.0.0.1:<port>` is cross-origin.
- `gitState()` runs `rev-parse --show-toplevel`, `rev-list --left-right --count @{upstream}...HEAD` (ahead/behind), `git diff --numstat HEAD` (line counts) and `git status --porcelain=v1 -z --untracked-files=all`. Untracked files show as `A` with their real line count; at most 300 files are listed.
- `gitDiff()` returns `git diff HEAD -- <path>` for tracked files and `git diff --no-index /dev/null <path>` for new ones, truncated at 80k chars.
- The pane (first block of `src/components/ContextPanel.tsx`) shows branch, `N 个文件 · +x −y`, ↑ahead/↓behind, one row per file, and on click the colored unified patch. The composer footer now reads the same source instead of the old hardcoded `2 files changed`.
- Click handlers are ordinary `onClick`; synthetic pointer clicks coming from automation sometimes miss inside the scrolling pane, so tests drive the rows through the accessibility tree (`AXButton "M src/App.tsx +19 −2"`).
- Freshness: the app polls `git-state` every 15s while the session is idle to keep the composer footer honest, and the open pane re-reads every 8s so a turn that just wrote files shows up without pressing refresh. When the tree is clean the pane hides the `0 个文件` summary and says so explicitly.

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

1. **web** — `npm ci` + `npm run build` (`tsc --noEmit` and the Vite bundle), uploading `dist`.
2. **sidecar** — compiles `daemon/src/index.ts` to a Linux binary with Bun, boots it, asserts `/health` answers, `/agents` returns the probe list with a bearer token, and returns **401** without one.
3. **rust** — `cargo check --all-targets` on `src-tauri` with a warm cache, after building the sidecar Tauri will bundle.

`.github/workflows/release.yml` runs on a `v*` tag: it builds an **unsigned** arm64 DMG and attaches it to a draft release. Signing and notarization need an Apple Developer ID, so those secrets are unused for now — unsigned means Gatekeeper wants a right-click → Open (or `xattr -dr com.apple.quarantine`).

```bash
git tag v0.1.0 && git push origin v0.1.0     # triggers the release job
```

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
npm run tauri build    # .app + .dmg in src-tauri/target/release/bundle
```

`src-tauri/binaries/` is gitignored; run `npm run daemon:build` before `tauri build` (the `externalBin` entry expects `binaries/agentd-<triple>`).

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
| Claude Code | `claude -p <text> --output-format stream-json --verbose --include-partial-messages --permission-mode acceptEdits` | Works end to end; streams incremental deltas and reports the real model back through `meta` |
| Cursor Agent | `cursor-agent -p <text> --output-format stream-json --stream-partial-output --workspace <cwd>` | Adapter implemented; this account currently reports “No models available” |
| Codex | `codex exec --json --skip-git-repo-check <text>` | Adapter parses `item.completed` / `agent_message`; the CLI is installed here but logged out, so the UI marks it 未登录 and a turn returns the 401 hint |
| Qoder / OpenCode | — | No `--acp` channel yet; the sidecar returns an explicit error instead of hanging |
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
7. Approval bus (`session/request_permission`) and per-run git worktrees.
8. ACP adapters (`initialize` → `session/new` → `session/prompt`, `session/update` events) for Qoder/OpenCode.
9. Sign, notarize, staple, ship a DMG and a Homebrew cask.
