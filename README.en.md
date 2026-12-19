# AgentDeck

[![CI](https://github.com/Luzhaotian/agentdeck/actions/workflows/ci.yml/badge.svg)](https://github.com/Luzhaotian/agentdeck/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-4bd6a8.svg)](LICENSE)

[简体中文](README.md) · **English**

A shared session layer for CLI subscriptions you already pay for: switch executor mid-session, keep the context, and see approvals and changes.

AgentDeck is a desktop window that drives the Claude Code, Codex, Cursor Agent, Qoder and OpenCode CLIs already installed on your machine. It does not reimplement the agent loop: every turn is still a real CLI process; AgentDeck owns the session, streaming, handoff, approvals, git changes and recovery. macOS, Windows and Linux.

## Screenshots

![Sidebar grouped by the executors found on this machine](docs/session.png)

![An approval card when Claude Code asks to run a command](docs/approval.png)

![Real git changes and a unified patch from the agent's workspace](docs/changes.png)

![Importing local history written by other CLIs in this workspace](docs/history.png)

## Quick start

Requirements: Node 22+, Bun 1.3+, Rust stable, and at least one local CLI (`claude` / `codex` / `cursor-agent` / `qoderclicn` / `opencode`).

```bash
git clone git@github.com:Luzhaotian/agentdeck.git
cd agentdeck
npm install
npm run daemon:build   # compile the sidecar to src-tauri/binaries/agentd-<triple>; rerun after editing daemon/
npm run tauri dev      # compile Rust and open the native window
```

When the window opens, the bottom-left reads `agentd 0.2.6` and the sidebar lists the executors it found. You can also run the sidecar alone:

```bash
npm run daemon:dev     # prints {"event":"listening","port":…,"token":…}
curl -s 127.0.0.1:<port>/health   # {"ok":true,"version":"0.2.6","db":true}
```

### What to do after a change

| Where you changed something | What it needs |
| --- | --- |
| `src/` (React UI) | nothing, Vite hot-reloads |
| `daemon/` (sidecar) | `npm run daemon:build`, then **restart** `npm run tauri dev` |
| `src-tauri/` (Rust) | `tauri dev` rebuilds and restarts the window itself |

### Checks and tests

```bash
npm test               # bun test tests: 43 cases, 6 files, ~13s
npm run check          # tsc --noEmit + vite build + daemon typecheck
npm run acp:selfcheck  # a real ACP client against scripts/mock-acp
npm run format:check   # prettier --check .
```

### Environment variables

| Variable | Meaning |
| --- | --- |
| `AGENTD_PORT` / `AGENTD_TOKEN` | sidecar port (0 = random by default) and auth token |
| `AGENTD_DB` | SQLite snapshot path; default macOS `~/Library/Application Support/AgentDeck/agentdeck.db` |
| `AGENTD_DATA` | override the app data directory (db, worktrees and MCP config live under it) |
| `AGENTD_CWD` | default working directory for sessions (set by the Rust shell) |
| `AGENTD_WORKSPACE` | override the workspace root the Rust shell would derive |
| `AGENTD_HISTORY_ROOT` | override the local history root (for tests / isolated instances) |
| `AGENTD_BIN_<AGENT>` | point an executor at another binary, e.g. `AGENTD_BIN_OPENCODE=$PWD/scripts/mock-acp` |
| `AGENTD_MAX_FILES` | file cap for the git change list, default 1000 |

## What it does

- **One window, real CLIs.** The sidebar groups by detected executor: `claude`, `codex`, `cursor-agent`, `qoderclicn`/`qoder`, `opencode`. Each group shows its real version; a logged-out executor is marked 「未登录」 and its `+` is disabled, a missing one goes into a grey 「未检测到」. Detection is cached in the sidecar and refreshed every 60 seconds.
- **Sessions.** Snapshots (sessions, messages, handoffs, which session is open) live in the `snapshot` table of a `bun:sqlite` database, written with a 700 ms debounce. Sessions can be renamed and deleted (two clicks to confirm); sidebar groups collapse and remember it; ⌘K searches.
- **Streaming and cancel.** Output streams into the chat over one WebSocket per turn. Stop sends `{type:"cancel"}`; the sidecar sends `SIGTERM`, then `SIGKILL` after 2.5 s, keeps the partial answer and ends the turn.
- **Handoff.** `交接` (⇧⌘H) attaches another session's record as a summary to the current session, or hands the whole session to another executor. Every turn's prompt is built by `buildPrompt()`: recent transcript capped at 14,000 characters, each handoff summary at 2,600. Context does not rely on the CLI's own memory.
- **Approvals.** For ACP agents (Qoder / OpenCode), `session/request_permission` becomes a card above the composer and can be answered mid-turn. Claude Code runs with a hidden `--permission-prompt-tool` that turns permission prompts into an MCP tool, which reaches the same card. Timeout (180 s), window close and cancel all refuse. There is also a non-persisted 「自动批准」 switch for this run that skips asking and allows everything.
- **Changes.** The 「变更」 tab reads real `git status` / `git diff`: branch, ahead/behind, per-file additions and deletions, and a unified patch when you click a file. It refreshes every 15 s while idle and every 8 s while the panel is open.
- **Isolated worktrees.** Any session can run in its own git worktree (branch `agentdeck/run-*`, directory outside the repo under the app data directory). Leaving a worktree with uncommitted changes is refused, so nothing is dropped silently.
- **Import local history.** Read-only parsing of what Claude Code, Codex and Cursor have already written for this workspace. You can 「导入为会话」 (import as a session) or 「带进当前会话」 (attach as next turn's handoff summary).
- **One window, one agentd.** A single-instance plugin; one daemon per database (a pid lock); `daemon_info` failures are not cached, the UI retries every 2.5 s with a manual retry button, and the Rust shell respawns the sidecar if it dies.

## Architecture

```
React UI
  │  invoke("daemon_info") → { port, token }      (Tauri command)
  │  ws://127.0.0.1:<port>/ws?token=…            (streaming)
  ▼
agentd (Bun sidecar, spawned by the Rust shell)
  │  spawns a CLI agent, parses stream-json / ACP session/update
  ▼
claude -p … --output-format stream-json --include-partial-messages
cursor-agent -p … --output-format stream-json --stream-partial-output
```

- The Rust shell (`src-tauri/src/lib.rs`) starts the sidecar with `AGENTD_PORT=0`, reads `{ port, token }` from the first stdout line, exposes it through the `daemon_info` command, and kills the child on exit.
- The sidecar binds only to 127.0.0.1 and requires the token; it watches its parent pid and exits on its own when the parent is gone.
- `daemon/src/acp.ts` is a small ACP client (JSON-RPC 2.0 over stdio): `initialize` → `session/new` (or `session/load`) → `session/prompt`; text chunks from `session/update` flow into the chat.
- A fresh agent process is started for every turn; the daemon remembers the last ACP sessionId per "Deck session + executor + cwd" in memory and tries `session/load` first next time, falling back to `session/new` and saying so in the chat.

## Executors

| Executor | Command | Notes |
| --- | --- | --- |
| Claude Code | `claude -p <text> --output-format stream-json --verbose --include-partial-messages --permission-mode default --mcp-config … --permission-prompt-tool mcp__agentdeck__approval` | works end to end; permission prompts become cards; with auto-approve on it uses `--dangerously-skip-permissions` |
| Codex | `codex exec --json --skip-git-repo-check <text>` | parses `item.completed` / `agent_message`; no per-request approval channel |
| Cursor Agent | `cursor-agent -p <text> --output-format stream-json --stream-partial-output --workspace <cwd>` | adapter implemented; no per-request approval channel |
| Qoder | `qoderclicn --acp` | real ACP client; verified with `scripts/mock-acp` when not installed locally |
| OpenCode | `opencode acp` | same as above |

## Layout

```
agentdeck/
├── src/                 React UI (components, glass styling, Agent metadata in data.ts)
├── src/lib/daemon.ts    sidecar WebSocket client
├── daemon/src/index.ts  Bun sidecar: /health, WS protocol, executor adapters
├── daemon/src/acp.ts    ACP client (JSON-RPC over stdio)
├── daemon/src/history.ts  read-only parser for Claude Code / Codex / Cursor transcripts
├── daemon/src/permission-mcp.ts  Claude Code permission-prompt MCP tool
├── src-tauri/           Rust shell, vibrancy, sidecar supervision, bundle config
├── scripts/             build-sidecar.sh, mock-acp, acp-selfcheck.ts, …
└── tests/               bun test end-to-end cases (real daemon process)
```

## Tests

Tests run a real daemon process: `startDaemon()` spawns `daemon/src/index.ts` with `Bun.spawn`, `AGENTD_PORT=0` for a random port, temporary `AGENTD_DB` / `AGENTD_DATA` paths, reads the `{"event":"listening"}` handshake from stdout for port and token, and speaks the protocol over a WebSocket client.

| File | Covers |
| --- | --- |
| `tests/context.test.ts` | handoff summary and history budgets, `buildPrompt` assembly, quota-error detection |
| `tests/daemon-basics.test.ts` | handshake, auth, HTTP, snapshot round-trip and restore after restart, `/agents`, git state and patch, approval acks, idle cancel |
| `tests/daemon-prompt.test.ts` | mock CLI streaming, worktree cwd override, cancel really kills the process, 401 message |
| `tests/daemon-worktree.test.ts` | worktree outside the repo, non-git repo refused, dirty tree refused, deleted once clean |
| `tests/history.test.ts` | the three directory encodings, slash / sidechain filtering, Cursor payload stripping, out-of-root id refused, WS round-trip |
| `tests/acp-session.test.ts` | ACP `session/load` restore, `session/new` fallback message, no cross-session bleed |

There are no automated UI tests: the interface lives in a WebView and is checked by hand with screenshots.

## CI and releases

`.github/workflows/ci.yml` runs five jobs on pushes to `main` and on PRs: **web** (`npm ci`, `npm run build`, daemon typecheck, `format:check`), **tests** (`bun test tests`), **commitlint** (only the commits introduced by this push / PR), **sidecar** (macOS / Linux / Windows matrix: build, start, assert `/health`, token-authenticated `/agents`, unauthenticated 401), **rust** (macOS / Linux / Windows matrix building the Tauri shell).

`.github/workflows/release.yml` runs four targets on `v*` tags and produces nine artifacts (macOS arm64 / x64 dmg and app.tar.gz, Windows exe and msi, Linux deb / rpm / AppImage). Release notes come from `RELEASE_NOTES.md`; a tag containing a hyphen is a pre-release.

Installers are currently **unsigned and not notarized** (no Apple Developer ID). If macOS blocks the first launch:

```bash
xattr -dr com.apple.quarantine /Applications/AgentDeck.app
```

Downloads are in [Releases](https://github.com/Luzhaotian/agentdeck/releases). There is also a self-hosted Homebrew tap:

```bash
brew trust luzhaotian/agentdeck
brew install --cask luzhaotian/agentdeck/agentdeck
```

## Known limits

- Codex and Cursor Agent have no mid-turn permission callback, only the global 「自动批准」 switch; use the terminal when you need fine-grained control.
- ACP `session/load` is implemented for interactive sessions only, and the cache is in memory (a daemon restart starts from `session/new`); Qoder / OpenCode are verified only with a mock.
- No automated UI tests.
- Installers are unsigned and not notarized; Linux / Windows have not been walked through by hand yet.
- The app only reads its own SQLite; other CLIs' records are read through 「导入本机历史」 (read-only, original files untouched).

## Commit conventions

Commits use Conventional Commits types plus a Chinese description, e.g. `feat(daemon): 会话切换后同步模型标签`. Allowed types: feat / fix / docs / style / refactor / perf / test / build / ci / chore / revert. `.husky/pre-commit` runs lint-staged (prettier) and `.husky/commit-msg` runs commitlint; full rules in `commitlint.config.mjs`.
