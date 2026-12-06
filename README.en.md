# AgentDeck

[![CI](https://github.com/Luzhaotian/agentdeck/actions/workflows/ci.yml/badge.svg)](https://github.com/Luzhaotian/agentdeck/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-4bd6a8.svg)](LICENSE)

**English** · [简体中文](README.md)

A command deck for coding agents — one window to run Claude Code, Codex, Cursor Agent, Qoder and OpenCode, switch models mid-conversation, and review every change before it lands. Runs on **macOS, Windows and Linux**.

> Status: early prototype, but the core loop is real. Prompts stream from a live CLI agent (Claude Code) through the Bun sidecar, sessions and messages persist in SQLite, stops actually kill the child process, one conversation can pull in another agent's history as a handoff summary, the `变更` tab reads the real working tree from git, and any session can run in its own git worktree on an `agentdeck/run-*` branch. Approval requests become a card you answer mid-turn — for ACP agents (Qoder / OpenCode) and for the Claude Code CLI alike — and a global 自动批准 switch covers unattended runs. Codex and Cursor Agent still run on their own all-or-nothing policy.

## Screenshots

![Sessions grouped by the executors actually installed on this machine](docs/session.png)

The sidebar is a probe result, not a list: the installed CLIs with their real versions, a yellow **未登录** badge plus a disabled `+` for a CLI that is installed but logged out, and a greyed "未检测到" row for the rest. The footer shows the live host and the number of detected executors.

![The approval card Claude Code raises before it runs a command](docs/approval.png)

When Claude Code wants to run a command it neither runs it straight away nor gets silently refused: a card appears first, 允许这一条 lets it run, and 拒绝 tells the model the step was declined.

![The task board: a goal split into tasks, each in its own worktree](docs/tasks.png)

The `任务` tab is the queue: a goal becomes a handful of tasks, each running in its own `agentdeck/run-*` worktree. The dashed badge means merged; a failed row can discard its worktree.

![Real git changes for the workspace the agent runs in](docs/changes.png)

![Clicking a file opens the actual unified patch](docs/patch.png)

The `变更` tab runs `git status` / `git diff` in the sidecar's workspace: branch, ahead/behind, per-file additions and deletions, and a click-through colored patch.

![Importing the transcripts other CLIs already wrote here](docs/history.png)

「导入本机历史」 reads (read-only) what Claude Code / Codex / Cursor already wrote in this workspace and turns the selected ones into normal sessions you can keep talking to. Repeats are labelled 已导入 and merely switch to the existing session instead of duplicating it.

## Quick start

Requirements: Node 22+, Bun 1.3+, Rust (stable, one-time `rustup`), and at least one local CLI (`claude` / `codex` / `cursor-agent`). Without one you can still use generic API-key providers.

```bash
git clone git@github.com:Luzhaotian/agentdeck.git
cd agentdeck
npm install
npm run daemon:build   # compile the sidecar into src-tauri/binaries/agentd-<triple> (once; rerun after touching daemon/)
npm run tauri dev      # build Rust and open the native window
```

When the window appears, the bottom-left corner shows `agentd 0.2.6` and the sidebar lists the executors it found; that means the sidecar is up. To inspect the sidecar on its own:

```bash
npm run daemon:dev     # runs the sidecar in the foreground and prints {"event":"listening","port":…,"token":…}
curl -s 127.0.0.1:<port>/health   # {"ok":true,"version":"0.2.6","db":true}
```

### Before starting, and when it looks stuck

```bash
pgrep -fl 'agentd-|tauri dev'          # leftovers from a previous run
lsof -nP -iTCP:1420 -sTCP:LISTEN       # Vite's port (strictPort: it fails instead of moving)
git status --porcelain                 # the git panel is only trustworthy on a known tree
```

`tauri dev` opens exactly one window. Launching a second instance is swallowed by the single-instance plugin (it raises the existing window) and never starts a second `agentd`.

### What to do after editing

| Changed | Action |
| --- | --- |
| `src/` (React UI) | Nothing; Vite hot-reloads. The occasional full reload is expected |
| `daemon/` (sidecar) | `npm run daemon:build`, then **restart** `npm run tauri dev` — the window keeps the sidecar it was started with |
| `src-tauri/` (Rust) | Nothing; `tauri dev` rebuilds and restarts the window itself |
| `.github/`, `*.md`, `daemon/`, `src-tauri/` | Already in the Vite watcher's ignore list, so they cannot trigger a full reload (a reload aborts the in-flight turn) |

### Environment overrides

| Variable | Effect |
| --- | --- |
| `AGENTD_PORT` | Sidecar port; `0` (random) by default, and `tauri dev` allocates one anyway |
| `AGENTD_DB` | Database path; defaults to `~/Library/Application Support/AgentDeck/agentdeck.db` on macOS |
| `AGENTD_TOKEN` | Fixed token instead of a random one (handy for curl) |
| `AGENTD_WORKSPACE` | Workspace root instead of the nearest directory holding `package.json` |
| `AGENTD_BIN_OPENCODE` / `AGENTD_BIN_QODER` | Point an executor at a different binary (used to demo ACP with `scripts/mock-acp`) |

```bash
# Try the approval card without installing OpenCode:
AGENTD_BIN_OPENCODE=$PWD/scripts/mock-acp npm run tauri dev
```

### Checks

```bash
npm run check          # tsc --noEmit + vite build + daemon typecheck
npm run acp:selfcheck  # real ACP client against scripts/mock-acp: initialize/session/prompt/approval/cancel
```
## Commit conventions

Commit messages use a Conventional Commits type plus a Chinese description, for example:

```text
feat(daemon): 会话切换后同步模型标签
fix(ui): 停止按钮在流式输出中途失效
docs: 补充 Windows 上的安装步骤
```

| type | Use it for |
| --- | --- |
| `feat` | A new feature |
| `fix` | A bug fix |
| `docs` | Documentation only |
| `style` | Formatting and whitespace, no logic change |
| `refactor` | Refactoring without changing behaviour |
| `perf` | Performance |
| `test` | Tests |
| `build` | Build system or dependencies |
| `ci` | CI configuration |
| `chore` | Housekeeping (releases, scaffolding) |
| `revert` | Reverting a commit |

The rules live in `commitlint.config.mjs`: the type must be one of the above (lower-case), the description must contain Chinese (release tags such as `chore(release): v0.2.6` are exempt), a trailing `。` is rejected, and the header is limited to 100 characters.

### Two hooks

- `pre-commit`: `lint-staged` runs `prettier --write` on the staged files only and folds the result into the commit. Type checking and the build stay in `npm run check` instead of the hook, which would be too slow.
- `commit-msg`: `commitlint` rejects a message that does not follow the rules.

Both are installed by `husky` through the `prepare` script on `npm install`. To run them by hand:

```bash
npm run format          # prettier --write .
npm run format:check    # prettier --check . (also what CI runs)
echo 'feat: 一句话' | npx commitlint   # try a single message
```

CI's `Commit messages` job checks only the commits this push or pull request introduces (`git log <base>..HEAD`). History predates the rule and is left alone.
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
- **Grouped sidebar.** Sessions are grouped under their agent (Claude Code, Codex, Cursor Agent, Qoder, OpenCode) with a count and a per-agent `+`; collapsed mode keeps a badge and a plus per agent. Within a group, sessions are separated by 今天 / 昨天 / 更早, computed from each session's `updatedAt`; the first message becomes the session title. Hovering a row reveals two buttons: a pencil to rename (double-clicking the title does the same, and the field selects the old name so typing replaces it) and a bin that turns into 「删除？」 and needs a second click. Deleting a running session cancels that turn first and drops its transcript; deleting the open session moves the selection to the next one. The group header itself is the fold toggle (its chevron turns to point right); folded groups are remembered in `localStorage` under `agentdeck.groups.folded`, and a search temporarily ignores folding so a hit can never hide behind a collapsed header. The search box focuses on ⌘K and, when nothing matches, tells you to press Esc to clear it.
- **Handoff.** `交接` (⇧⌘H) opens `src/components/HandoffDialog.tsx`. Import attaches another session's transcript to the current one (`session.handoffs`); switching to another agent clones the messages into a new session and marks it `inheritedFrom`. Both end up in `buildPrompt()` (`src/lib/context.ts`): recent transcript capped at 14k chars, each handoff summary capped at 2.6k, so every turn re-sends the relevant context instead of relying on the CLI's memory. The handoff summary is read from that other session's own transcript; the active session is sent as history only, and the current request appears once.
- **Cancel.** The stop button sends `{type:"cancel"}` over the socket; the sidecar `SIGTERM`s the child, `SIGKILL`s it 2.5 s later, answers `done{cancelled:true}`, and the UI appends `已停止这一轮执行。` while keeping the partial answer.
- **Quota guard.** If an agent reports a quota/auth failure, the UI shows a banner with a handoff CTA instead of silently dying.

## Importing local history

The 「导入本机历史」 button under 「引入其他 Agent 的上下文」 reads the transcripts the other CLIs already wrote for this workspace. The button shows how many are importable; the count is fetched once the deck is live and refreshed every two minutes. The dialog offers two actions:

- **导入为会话** turns each transcript into a normal AgentDeck session, so you can say the next sentence here instead of going back to a terminal.
- **带进当前会话** creates no session: the transcript is compressed into a handoff summary attached to the session that is open right now (the same path as 「交接」), effective on the next turn. The sidebar gains no row — the record lives as a `hidden` session used only to resolve the title and the summary, and removing the handoff in the context pane deletes it too.

- **Three sources, all read-only.** `~/.claude/projects/<slug>/*.jsonl`, `~/.codex/sessions/**/rollout-*.jsonl` (filtered by `session_meta.payload.cwd` so only this workspace matches) and `~/.cursor/projects/<slug>/agent-transcripts/*.txt`. `AGENTD_HISTORY_ROOT` swaps the root for tests and second isolated instances.
- **The two directory encodings differ.** Claude Code stores `/Users/me/repo` as `-Users-me-repo` (leading dash), Cursor stores `Users-me-repo` (no dash). `history.ts` therefore has `claudeSegment()` and `cursorSegment()`; sharing one slug found nothing in real data.
- **Noise is not conversation.** The Claude parser skips `isSidechain`/`isMeta` records and drops slash-command wrappers (`command-name`, `local-command-stdout` and friends, including their content). Cursor's transcript is parsed with an indentation state machine: `[Thinking]` and the payload of `[Tool call]`/`[Tool result]` are discarded, and only the unindented lines after a tool call are the real answer. Tags like `user_query` are unwrapped, not dropped — dropping them filtered out the entire user side. AgentDeck's own preamble (「你正在 AgentDeck 桌面端里执行任务…」) is stripped by taking everything after `## 当前请求`.
- **Limits.** At most 40 files, 200 turns per file, 8000 characters per turn; files over 12 MB are skipped.
- **Safety.** A record id is `agent:/absolute/path`; it is resolved and must stay inside one of the three allowed roots, otherwise the read returns null — this protocol must never become an arbitrary file reader.
- **Re-importing** jumps to the session that was already created instead of duplicating it, and importing never writes to the original file.

Verified with a real run: Cursor had worked in this repo, the dialog listed it (`梳理一下项目`, 2 messages, 12 minutes ago), importing it created a Cursor session with the real architecture summary, the toast said 「已导入 1 份记录，共 2 条消息」, and it survived a restart.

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

ACP agents and the Claude Code CLI both raise a card in the middle of a turn and wait for your answer. Codex and Cursor Agent still only have the global switch in the composer.

### ACP agents: a real per-request approval

ACP agents send `session/request_permission` in the middle of a turn, which is a request/response pair — the agent parks until it is answered. The daemon forwards it to the window as a `permission` event and blocks; the window shows an approval card above the composer with the options the agent offered (`允许 / allow_once`, `拒绝 / reject_once` …), and the answer goes back over a separate short socket as `permission-reply`. The streaming socket cannot answer for itself: it is inside the parked turn.

Details that are not obvious from the outside:

- The pending request lives in a daemon-wide map, not on the socket, because the reply arrives on a different connection.
- A reply is routed by the **session id** carried on both the event and the reply, not by the daemon-local request id alone, so two sessions parked at the same time each get their own answer. A reply whose id and session disagree is refused.
- 180s with no answer counts as a refusal, and closing the window refuses everything it owns, so a parked turn can never leak a child process.
- Cancelling a turn while a card is up refuses the request first and then cancels the turn.
- With 自动批准 on, the card never appears: the daemon picks the first `allow_*` option itself.
- Verified against the mock agent both ways: allow → `✓ 已允许：运行 ls -l` … `done(end_turn)`; refuse → `⚠️ 已拒绝：运行 ls -l` … `done(refusal)` (`scripts/approval-probe.ts`).

### Claude Code CLI: a permission prompt turned into an MCP tool

You will not find it in `claude --help`, but 2.1.74 has a hidden `--permission-prompt-tool <tool>` (only effective with `--print`): when the CLI needs tool permission it calls that MCP tool first and lets an outside party decide. Before each turn the daemon writes a config to `~/Library/Application Support/AgentDeck/mcp/<session>-<ts>.json` (0600) that points at *this project's own* stdio MCP server, started with `--mcp-permission`; the CLI then calls `mcp__agentdeck__approval` with `{tool_name, input}`.

That server POSTs the request to the daemon's `/permission`, which reuses the same `pendingPermissions` map as ACP and emits a `permission` event with `kind: "cli"`; the card offers 允许这一条 / 拒绝. The answer travels back as JSON to the CLI, which then runs the tool or gives up. The full chain is: card → `permission-reply` on the second socket → HTTP → the MCP tool's return value → the CLI continues.

Two constraints that only showed up by reading the binary:

- **Allow must carry `updatedInput`.** In the CLI's zod schema `updatedInput` is not optional, so `{"behavior":"allow"}` alone is rejected as `Invalid input` and the model concludes it was refused by the system. Allow therefore echoes the original `input`; deny must carry a `message`.
- **`--permission-mode default` is required.** 2.1.74's `acceptEdits` lets Bash through on its own (measured: `claude -p 'touch accept-edits.txt && ls' --permission-mode acceptEdits` executes it), so the card would never appear. `acceptEdits` is only the fallback when the MCP config cannot be written.

Verified end to end against the real CLI: `[card] Bash：touch e2e-allow.txt && ls` → allow → the command really ran, the model pasted the `ls` output and the file existed on disk; deny → the model replied 「看起来你在 AgentDeck 中拒绝了这条命令」 and the file was never created. The MCP config is deleted when the turn ends.

### The explicit 自动批准 switch

The composer still has a global switch that means "stop asking, let it all through":

- **On (自动批准).** Every turn of this app run gets `--dangerously-skip-permissions`, so Bash, git and tests run directly and no card appears (ACP permission requests are also answered by the daemon, which picks the first `allow_*` option). Verified end to end: a turn asking for `touch autoapprove-ok.txt && ls -l autoapprove-ok.txt` returned the real `ls` line and the file existed on disk.
- **Off (default).** Claude Code goes through the cards above. Codex (`codex exec`) and Cursor Agent (`cursor-agent -p`) have no such channel and the switch does not apply to them either: they run with their own non-interactive defaults, so use a terminal when you need precise control.

The switch is deliberately not persisted: a fresh launch is always back to off, because it is the one setting that lets an agent run arbitrary commands, and it should never be inherited silently from a previous window.

## ACP agents (Qoder / OpenCode)

`daemon/src/acp.ts` is a small Agent Client Protocol client: JSON-RPC 2.0 over stdio, one object per line.

```
initialize            -> protocolVersion, agentCapabilities, agentInfo
session/new {cwd}     -> sessionId
session/load {sessionId, cwd} -> sessionId (resume the previous turn's session)
session/prompt {sessionId, prompt:[{type:"text",text}]} -> {stopReason}
session/update        <- agent_message_chunk / tool_call (streamed into the chat)
session/request_permission <- answered by the window (a card) or by 自动批准
session/cancel        -> stop the turn
```

Because `session/request_permission` is a real request/response, an approval decision can reach an ACP agent mid-turn: the request becomes a card in the window (see [Approvals](#approvals)), and with 自动批准 on the daemon answers it itself instead. Claude Code gets the same outcome through its MCP permission tool.

Every turn still starts a fresh agent process (same as the CLI adapters), so the daemon remembers the ACP `sessionId` for a given deck session + executor + cwd and asks `session/load` first; when the agent supports it the next turn continues the same ACP session, and when it fails (unsupported, or the new process no longer knows the id) it falls back to `session/new` and writes 「上一轮的 ACP 会话已不存在，这一轮新开了一个。」 into the chat — it never pretends the context survived.

The cache is in memory only (a daemon restart starts from `session/new`) because the ACP session id lifetime belongs to the agent. Covered by `tests/acp-session.test.ts`: the second turn replies 「已恢复上一轮会话。」, another deck session does not inherit it, and deleting the mock's state file makes the fallback say so.

Verified without Qoder/OpenCode installed:

- `scripts/mock-acp-agent.ts` implements just enough of the server side (`session/update` chunks, a permission request, `session/cancel`, `session/load`; `MOCK_ACP_STATE` persists session ids to a file so an agent that remembers across processes can be simulated).
- `bun scripts/acp-selfcheck.ts` drives it through the real client: approval granted → `end_turn` + `权限已允许`; approval refused → `refusal` + `权限被拒绝`.
- `bun scripts/approval-probe.ts` drives the approval bus through a running sidecar: allow, refuse, and two turns parked at once answered by session id (CI runs it on macOS and Linux).
- The sidecar accepts `AGENTD_BIN_<AGENT>` as a test hook (`AGENTD_BIN_OPENCODE=$PWD/scripts/mock-acp`), so the whole app can run an ACP turn even when the CLI is missing.
- Turn-level checks: with 自动批准 on the turn streams chunks and ends `stopReason=end_turn`; with it off it ends `refusal`; cancelling a slow turn returns `done{cancelled:true}` and leaves no agent process behind.

## Settings: API keys and custom models

The gear at the bottom of the sidebar (present in collapsed mode too) opens Settings. It exists for the case where no CLI is installed, or where you want a model the local CLI does not route to: enter a base URL and a key, and you can chat in the same window.

- **Two protocols cover every vendor.** `OpenAI-compatible` (`POST <base>/chat/completions`) covers DeepSeek, Moonshot, Zhipu GLM, Qwen, SiliconFlow, OpenRouter, vLLM, Ollama, LM Studio and friends; `Anthropic Messages` (`POST <base>/v1/messages`) covers Anthropic and compatible gateways. The one-click presets are shortcuts only — the "custom" entry takes **any** base URL speaking either protocol.
- **Custom models.** Type any model id by hand (including a vendor's own deployment name), or press "fetch models" to call `GET <base>/models` (`GET <base>/v1/models` for Anthropic) and pick from what the account really offers.
- **Where the key lives.** A dedicated `settings` table in `agentdeck.db`, separate from the session snapshot: the snapshot is a cache the window rewrites constantly, and a credential should not travel with it. `/agents` reports only whether a key exists; the window reads the full config over a separate `settings-get` when you open Settings (same `127.0.0.1` + token). The outbound HTTP request is made by agentd, not by the renderer.
- **What API mode cannot do.** It is chat-only — no file reads/writes, no command execution, no approval cards. Switch back to a CLI executor to change code; the UI says so explicitly.
- **Cancel and errors.** Stop maps to `AbortController.abort()` for API turns. A non-2xx response shows the status and the first 300 characters of the body in the bubble, and a stream that ends with no text raises an explicit error instead of leaving an empty answer.

## Task orchestration

The sidebar answers *which agents exist on this machine*. Orchestration answers the next question: given a goal, who does the work, how is it split, and where does it run? It lives in the **任务** tab of the right panel: write a goal, press 拆解并派发 (or hit ⌘↵), and every task shows its agent, branch, status and result.

- **Protocol**: send `{"type":"orchestrate","goal":"…","autoApprove":true}`, subscribe with `{"type":"tasks"}`, cancel one task with `{"type":"task-cancel","id"}`, merge a finished one back with `{"type":"task-merge","id"}`, throw away a failed run's worktree with `{"type":"task-discard","id"}`, drop finished ones with `{"type":"tasks-clear"}`. Tasks persist in the `tasks` table; a task that was running when the daemon died is queued again.
- **Planning**: one usable agent (claude → codex → cursor) is asked, with an `AGENTD_PLAN_V1` marker, to answer only `[{"title","detail"}]`. JSON wrapped in prose or fences still parses (outermost array, every item validated). If planning fails — missing CLI, not logged in, no JSON — the goal degrades to a single task with the reason attached instead of being dropped.
- **Dispatch**: `daemon/src/orchestrator.ts` holds only the queue and knows nothing about processes; prompts, argv, worktrees and cancellation are injected from `daemon/src/index.ts`. Defaults are two tasks at a time (`AGENTD_MAX_PARALLEL`) and one per agent (`AGENTD_AGENT_PARALLEL`), across installed, wired agents whose `auth` is not `missing`, least-loaded first, so work spreads out instead of piling onto the first agent.
- **Isolation**: every task gets its own git worktree on an `agentdeck/run-…` branch (timestamp plus sequence and random suffix, so two tasks starting in the same second do not collide). Cancelled or failed tasks lose their worktree only when it is clean; uncommitted edits stay.
- **Unattended runs need the opt-in**: `orchestrate` refuses when `autoApprove` is false — headless CLIs have no mid-turn permission channel.
- **Verified end to end** (`npm run orchestrator:probe`, mock CLIs): three tasks, two agents, concurrency 2, every task `done` in its own existing worktree; the list survives a restart; cancelling a running task marks it `cancelled`, kills the child and removes the clean worktree.
- **Board**: grouped by goal; each row is status + title + agent + branch, and expands to the task brief, the agent's text and any error. Queued/running rows offer 取消, finished-but-unmerged rows offer 合并回主干, merged rows show a badge, and failed runs keep their worktree until 清理工作树 is pressed.
- **Merging back**: refuses a dirty main workspace (the toast says why), then `git merge --no-ff` into the current branch; a conflict is aborted and reported, so the repo is never left half-merged. On success the worktree and the `agentdeck/run-*` branch are deleted and the row stops advertising a branch that no longer exists.
- **Failures keep their changes**: a failed or cancelled run only loses its worktree when it is clean, so the edits stay inspectable; 清理工作树 is the explicit way to throw them away.
- **Sessions are not reused across tasks**: orchestration still spawns a fresh process and session per task; `session/load` landed for interactive ACP sessions only (see below).
## One window, one agentd

Three things guarantee a database only ever has one writer:

- **Single instance.** `tauri-plugin-single-instance` is registered first in the builder chain (register it later and the second process starts its own sidecar first; the two 700ms-debounced snapshots then overwrite each other, which looks like lost sessions). Launching the app again just raises the existing window.
- **One daemon per database.** agentd takes a pid lock (`agentdeck.db.lock`) at startup. If the holder is alive it waits out the 1.5s orphan watchdog window and exits; if the holder is dead it takes over. The lock is removed on exit, so a crash never blocks the next launch. Verified: a second sidecar on the same `AGENTD_DB` exits after 7s with "another daemon already owns" while the first keeps serving.
- **Disconnects heal themselves.** A failed `daemon_info` is **not cached** (the old code cached `null`, so a window that missed the sidecar sat on "0 executors / agentd not connected" forever). The probe retries every 2.5s while disconnected, the main area shows "agentd 还没连上" with a "重试连接" button, and history reloads once the sidecar answers. A sidecar that **died** is respawned too: the probe calls the Rust `ensure_daemon` command first, which notices the exited child and starts a new one — the webview cannot spawn processes, so before this the only fix was quitting the app. Verified: after `kill`ing agentd the next probe brought a new one up and the UI recovered to 3 executors on its own.
## Layout

```
agentdeck/
├── src/                 React UI (components, glass styles, data.ts agent metadata)
├── src/lib/daemon.ts    WebSocket client for the sidecar
├── src/components/SettingsDialog.tsx  API-key providers and custom models
├── daemon/src/index.ts  Bun sidecar: /health + WS prompt stream + CLI adapters
├── daemon/src/providers.ts  API-key backends (OpenAI and Anthropic SSE)
├── src-tauri/           Rust shell, vibrancy, sidecar supervision, bundle config
├── scripts/             build-sidecar.sh, make-icon.py
└── vite.config.ts       dev server on :1420
```

## Tests

```bash
npm test                 # whole suite (bun test tests)
bun test tests/daemon-tasks.test.ts   # one file
```

The suites drive the **real daemon**, not stubbed modules: `startDaemon()` spawns `daemon/src/index.ts` with `Bun.spawn`, takes a random port via `AGENTD_PORT=0`, points `AGENTD_DB` at a throwaway database and `AGENTD_DATA` at a throwaway data directory (worktrees land there too), reads the port and token from the `{"event":"listening"}` handshake on stdout, then speaks the websocket protocol. Each file gets its own database and cleans up on exit. 69 cases, about 16 seconds.

| File | Covers |
| --- | --- |
| `tests/orchestrator.test.ts` | plan parsing (fenced JSON, missing fields, title truncation, item cap), scheduling (parallel caps, least-loaded assignment, cancel, restart resets running→queued, `clear` keeps live tasks) |
| `tests/providers.test.ts` | settings normalization, OpenAI `"/models"` and Anthropic `"/v1/models"` discovery, both SSE streams parsed incrementally, non-2xx surfaced as errors |
| `tests/context.test.ts` | handoff summaries and the history budget (keep newest, truncate by characters), `buildPrompt` ordering, quota-error detection |
| `tests/daemon-basics.test.ts` | handshake, `ping`, token-less sockets refused, HTTP `/health` open while `/state` needs the token, snapshot round-trip and restore across a restart (including `activeId`), `/agents`, git state and patches, approval acks, cancel while idle |
| `tests/daemon-prompt.test.ts` | mock CLI streaming (started/meta/chunk/done), worktree overrides cwd, a second prompt on one socket, cancel really kills the child, a 401 becomes a "run the login command" message |
| `tests/daemon-worktree.test.ts` | one worktree per run (outside the repo), non-git workspaces refused, dirty trees refused on exit, clean trees removed with their branch, a missing path rejected |
| `tests/daemon-tasks.test.ts` | full orchestration over the websocket: refused without auto-approve, plan then dispatch, all tasks done, merge refused on a dirty tree, branch gone after merging, discarding a failed task's worktree, clearing finished tasks |
| `tests/history.test.ts` | history import: both directory encodings, slash-command and sidechain filtering, Cursor thinking/tool payloads dropped, out-of-root ids refused, the `history` / `history-import` websocket round-trip |

Two real bugs surfaced while writing these and are fixed: the snapshot dropped `activeId` (a restart always opened the first session), and `appDataDir()` had no escape hatch (tests would write worktrees into the real user directory) — that escape hatch is now `AGENTD_DATA`.

There are no UI unit tests: the interface lives in a WebView and would need the Playwright/tauri-driver stack. UI changes are checked by hand plus screenshots.

## CI and releases

`.github/workflows/ci.yml` runs on every push to `main` and every PR, in five jobs:

1. **web** — `npm ci`, `npm run build` (`tsc --noEmit` and the Vite bundle) and `npm run typecheck:daemon` (the sidecar's TypeScript checked against `@types/bun` via `tsconfig.daemon.json`), uploading `dist`.
2. **sidecar** — a matrix over `ubuntu-latest`, `macos-latest` and `windows-latest`: compile `daemon/src/index.ts` with Bun for the host, boot it, assert `/health` answers, `/agents` returns the probe list with a bearer token, and returns **401** without one. Then two protocol checks against the mock agent: `bun scripts/acp-selfcheck.ts` (the ACP client's allow/refuse paths) and `bun scripts/approval-probe.ts` (the approval bus, including two turns parked at once and a reply routed by session rather than by a stale id). Boot-and-check lives in a single step on purpose: the sidecar exits as soon as its parent goes away, so it cannot survive into a later step. The mock is wired in with `AGENTD_BIN_OPENCODE=$PWD/scripts/mock-acp`.
3. **tests** — `bun test tests` (see *Tests* above), with a timeout; the suites boot a real daemon and use git worktrees, so the runner needs git.
4. **commitlint** — checks only the commit messages this push or PR introduces.
5. **rust** — `cargo check --all-targets` on `src-tauri`, matrix over macOS, Windows and Ubuntu 22.04 (with the Qt/WebKitGTK dev packages installed), after building the sidecar Tauri will bundle.

`.github/workflows/release.yml` runs on a `v*` tag and builds four targets — macOS arm64, macOS x64 (cross-compiled from an arm64 runner so it does not wait hours for the last Intel image), Windows x64 (NSIS + MSI) and Linux x64 (deb + AppImage + rpm) — attaching each bundle to the GitHub release. The macOS bundles are **signed, notarized and stapled** whenever the Apple secrets are configured (see *Code signing* below) and fall back to unsigned otherwise; Windows SmartScreen would need a separate code-signing certificate, which this repo does not have.

On current macOS the Gatekeeper dialog only offers **Done** and **Move to Trash** — there is no Open button. To run an unsigned build:

1. Click **Open Anyway** in System Settings → Privacy & Security (macOS 15+ then asks for your password on that page; clicking again on the dialog does not help);
2. If it is still blocked, run `xattr -dr com.apple.quarantine /Applications/AgentDeck.app`;
3. As a last resort, bypass LaunchServices with `open -a /Applications/AgentDeck.app`.

On Apple Silicon, download the **`aarch64.dmg`**: the `x64.dmg` contains a thin `x86_64` binary that needs Rosetta 2, and without Rosetta the process exits silently with no window. On Windows, "More info → Run anyway".

## Code signing

Whether the installers are signed depends on the repository secrets, not on the workflow:

| State | Result |
| --- | --- |
| no secrets | unsigned bundles, as before; users click *Open Anyway* or run `xattr -dr com.apple.quarantine` |
| all Apple secrets set | signed with a Developer ID, notarized by `notarytool`, ticket stapled into the `.app` and the `.dmg`, Gatekeeper accepts it |

Secrets (Settings → Secrets and variables → Actions):

| secret | what it is |
| --- | --- |
| `APPLE_CERTIFICATE` | base64 of the exported `.p12`: `openssl base64 -A -in DeveloperID.p12 -out cert-base64.txt` |
| `APPLE_CERTIFICATE_PASSWORD` | the password you gave that `.p12` |
| `APPLE_SIGNING_IDENTITY` | the full name from `security find-identity -v -p codesigning`, e.g. `Developer ID Application: Your Name (TEAMID)` |
| `APPLE_ID` | the Apple ID email |
| `APPLE_PASSWORD` | an **app-specific password** from appleid.apple.com, not the login password |
| `APPLE_TEAM_ID` | Team ID from the membership page |
| `KEYCHAIN_PASSWORD` | any random string; it only protects the throw-away CI keychain |

One-time setup on any Mac:

1. Join the Apple Developer Program ($99/year). A free account can sign but cannot notarize, so Gatekeeper still blocks the result.
2. Keychain Access → Certificate Assistant → *Request a Certificate From a Certificate Authority*, save to disk; create a **Developer ID Application** certificate on developer.apple.com, upload the CSR, download the `.cer` and add it to the login keychain.
3. Expand the certificate under *My Certificates*, right-click the private key → *Export* as `.p12` with a password.
4. `openssl base64 -A -in DeveloperID.p12 -out cert-base64.txt` and paste the file into `APPLE_CERTIFICATE`.
5. Use an app-specific password for `APPLE_PASSWORD`; copy the identity string verbatim into `APPLE_SIGNING_IDENTITY`.

If `security find-identity -v -p codesigning` reports **0 valid identities** after the import, the `.p12` probably lacks the private key or the Apple WWDR intermediate is missing (Certificates → Apple Worldwide Developer Relations on developer.apple.com). The workflow fails there with an explicit message rather than waiting for notarization to reject the build.

> A trap worth knowing: **never** declare `APPLE_SIGNING_IDENTITY` (or the notarization variables) at job level. When the secret is absent it becomes an empty string, and Tauri only checks whether the variable *exists*, so an unsigned build runs `codesign --sign ""` and dies at `Signing with identity ""` / `no identity found` — that is how the first v0.2.3 run went red. The workflow now exports those variables into `$GITHUB_ENV` only after the certificate has actually been imported.

What the workflow does (`.github/workflows/release.yml`):

- `Import the Developer ID certificate` imports the `.p12` into a temporary keychain and exports `MACOS_SIGNED=1`. With no `APPLE_CERTIFICATE` it exits early and every signing step is skipped, so forks keep producing unsigned builds.
- `Sign the sidecar` signs `agentd-<triple>` with the hardened runtime and `src-tauri/Entitlements.plist` (`allow-jit`, `allow-unsigned-executable-memory`, `disable-library-validation` — Bun needs them). The sidecar is a nested executable: leave it unsigned and notarization fails with *code object is not signed at all*.
- The bundling step gets `APPLE_ID` / `APPLE_PASSWORD` / `APPLE_TEAM_ID`, so the Tauri CLI runs `notarytool submit --wait` and `xcrun stapler staple` for both the `.app` and the `.dmg`.
- `Verify the macOS signature` fails the job on `codesign --verify --deep --strict` (including `Contents/MacOS/agentd`); `spctl` and `stapler validate` only warn, because they talk to Apple's CDN and a slow network should not turn a correct build red.

Verify locally:

```bash
codesign --verify --deep --strict --verbose=2 /Applications/AgentDeck.app
codesign -dv --verbose=2 /Applications/AgentDeck.app        # Authority=Developer ID Application ...
spctl -a -vvv -t exec /Applications/AgentDeck.app            # accepted, source=Notarized Developer ID
xcrun stapler validate /Applications/AgentDeck.app
```

With the secrets in place you have to **push a new tag** — the workflow only runs on `v*` tags, and existing releases are not re-signed.

Windows SmartScreen needs a different certificate (OV/EV or Azure Trusted Signing; Tauri reads `bundle.windows.certificateThumbprint` or the `AZURE_*` variables). That is not wired up here.

### Install with curl

No browser needed, and the quarantine flag is cleared in the same step:

```bash
# Apple Silicon
curl -fsSL -o /tmp/AgentDeck.dmg \
  https://github.com/Luzhaotian/agentdeck/releases/download/v0.2.6/AgentDeck_0.2.6_aarch64.dmg
# Intel
# curl -fsSL -o /tmp/AgentDeck.dmg \
#   https://github.com/Luzhaotian/agentdeck/releases/download/v0.2.6/AgentDeck_0.2.6_x64.dmg

hdiutil attach -nobrowse -readonly /tmp/AgentDeck.dmg
cp -R "/Volumes/AgentDeck/AgentDeck.app" /Applications/
hdiutil detach "/Volumes/AgentDeck"
xattr -dr com.apple.quarantine /Applications/AgentDeck.app
open -a /Applications/AgentDeck.app
```

Or install straight from the `.app.tar.gz` (smaller download, you create the directory yourself):

```bash
arch=aarch64   # x64 on Intel
curl -fsSL -o /tmp/AgentDeck.tar.gz \
  "https://github.com/Luzhaotian/agentdeck/releases/download/v0.2.6/AgentDeck_${arch}.app.tar.gz"
mkdir -p /Applications && tar -xzf /tmp/AgentDeck.tar.gz -C /Applications
xattr -dr com.apple.quarantine /Applications/AgentDeck.app
open -a /Applications/AgentDeck.app
```

Linux: `curl -fsSL -o AgentDeck.AppImage <release>/AgentDeck_0.2.6_amd64.AppImage && chmod +x AgentDeck.AppImage && ./AgentDeck.AppImage`, or `sudo dpkg -i` the `.deb`. Windows (PowerShell): `Invoke-WebRequest -Uri <release>/AgentDeck_0.2.6_x64-setup.exe -OutFile AgentDeck-setup.exe`, then run it.

> The `v0.2.6` above must match the tag you want; resolve the current one with `curl -s https://api.github.com/repos/Luzhaotian/agentdeck/releases/latest | grep tag_name`. The `xattr` step is still required: an unsigned build fails Gatekeeper even when fetched with curl.

### Homebrew

There is a personal tap ([Luzhaotian/homebrew-agentdeck](https://github.com/Luzhaotian/homebrew-agentdeck)) serving the released DMGs. The build is not notarized, so if Gatekeeper blocks the first launch run `xattr -dr com.apple.quarantine /Applications/AgentDeck.app`.

```bash
# Homebrew 5+ refuses to load a third-party tap until it is trusted once
brew trust luzhaotian/agentdeck
brew install --cask luzhaotian/agentdeck/agentdeck
brew upgrade --cask agentdeck   # follows later tags
```

Official `homebrew/cask` is still out of reach (see “Publishing a Homebrew cask” below). Without Homebrew, `scripts/install.sh` downloads the newest DMG, clears quarantine and installs into `/Applications`:

```bash
# latest tag
curl -fsSL https://raw.githubusercontent.com/Luzhaotian/agentdeck/main/scripts/install.sh | bash

# or pin a release
curl -fsSL https://raw.githubusercontent.com/Luzhaotian/agentdeck/main/scripts/install.sh | AGENTD_VERSION=v0.2.6 bash
```

It picks `aarch64.dmg` / `x64.dmg` from the CPU and uses `sudo` only if `/Applications` is not writable.

- **Release notes live in `RELEASE_NOTES.md`.** The workflow renders it through `actions/github-script` (only the `{{tag}}` placeholder is substituted) and passes the result to `tauri-action`, so the notes can be edited like any other file.
- **Pre-release is derived from the tag**: a tag containing a hyphen (`v0.2.6-rc1`, `v0.3.0-beta.2`) is marked *Pre-release*; a plain `v1.2.3` is a normal release. Nothing to change in the workflow to promote a build.

```bash
git tag v0.2.6 && git push origin v0.2.6     # triggers the release job for all four targets
```

## Publishing a Homebrew cask

**Current state: it cannot go into official `homebrew/cask` yet — it fails two hard requirements, and `brew audit --new` rejects it.**

1. **Gatekeeper.** Homebrew applies quarantine to cask downloads and lets Gatekeeper assess them; executable artifacts in official casks must pass on a default macOS configuration. This build is unsigned and un-notarized, so users must click *Open Anyway* or run `xattr` — exactly what the cask trust model forbids (Homebrew Security and Supply Chain → *Casks have a different trust model*). The first step is therefore **Developer ID signing + notarization + stapling**.
2. **Notability.** A new package needs public interest beyond its author: a GitHub repo normally needs **30 forks / 30 watchers / 75 stars** (**90 / 90 / 225** for a self-submission by the owner). The repo must also be at least 30 days old. It is currently 0, so even once signed it belongs in a **personal tap** first.

### What is already in place

| Item | Status |
| --- | --- |
| Stable, versioned download URL (`/releases/download/<tag>/<file>`) | yes |
| `version` and `sha256` derivable from the URL | yes — `brew create --cask <url>` fills them |
| `livecheck` can see new releases | yes — the GitHub release URL works by default |
| Both architectures (arm64 + Intel) | yes — two DMGs, `arch arm: "aarch64", intel: "x64"` in the cask |
| Developer ID signature + notarization + staple | no — needs Apple Developer Program ($99/yr) |
| Notability threshold (stars/forks/watchers) | no — needs time and reach |
| Distribute from a personal tap | yes — [homebrew-agentdeck](https://github.com/Luzhaotian/homebrew-agentdeck), bumped by the release workflow when `TAP_TOKEN` exists |

### Personal tap (available today)

The tap lives in its own repository, [Luzhaotian/homebrew-agentdeck](https://github.com/Luzhaotian/homebrew-agentdeck); the name must start with `homebrew-` for `brew` to find it:

```bash
brew trust luzhaotian/agentdeck
brew install --cask luzhaotian/agentdeck/agentdeck
```

`brew trust` is a Homebrew 5 gate: casks from a third-party tap are not loaded until the tap is trusted, and a non-interactive install stops with `Refusing to load cask … from untrusted tap`. An unsigned build is fine in a **personal tap** (keep the checksum and tell people about `xattr`); only the official tap enforces Gatekeeper. The cask today (`Casks/agentdeck.rb`):

```ruby
cask "agentdeck" do
  arch arm: "aarch64", intel: "x64"

  version "0.2.6"
  sha256 arm:   "6edc41bd…",
         intel: "f90a4563…"

  url "https://github.com/Luzhaotian/agentdeck/releases/download/v#{version}/AgentDeck_#{version}_#{arch}.dmg"
  name "AgentDeck"
  desc "One window for Claude Code, Codex and Cursor Agent"
  homepage "https://github.com/Luzhaotian/agentdeck"

  livecheck do
    url :url
    strategy :github_latest
  end

  depends_on macos: :big_sur

  app "AgentDeck.app"

  caveats <<~EOS
    This build is not signed or notarized. If macOS says AgentDeck is damaged:
      xattr -dr com.apple.quarantine #{appdir}/AgentDeck.app
  EOS

  zap trash: [
    "~/Library/Application Support/AgentDeck",
    "~/Library/Caches/dev.agentdeck.app",
    "~/Library/Preferences/dev.agentdeck.app.plist",
    "~/Library/Saved Application State/dev.agentdeck.app.savedState",
    "~/Library/WebKit/dev.agentdeck.app",
  ]
end
```

Notes:

- `arch arm: "aarch64", intel: "x64"` is what turns one cask into the two DMG filenames. Do **not** use `version :latest` + `sha256 :no_check`; a personal tap should keep checksums, and the official tap does not exempt unsigned builds.
- Both `sha256` values come from [scripts/update-cask.mjs](scripts/update-cask.mjs), which reads the `digest` field GitHub reports for each uploaded asset — no 40 MB download.
- `app "AgentDeck.app"` is the only artifact stanza needed. `zap trash` covers the database plus caches, preferences and WebKit data.
- The build is not notarized, so the cask carries a `caveats` block: `brew install` prints the `xattr -dr com.apple.quarantine` hint, and the README repeats it. Delete the block once signing lands.
- **The cask is bumped on release**: the `cask` job at the end of `release.yml` runs only when `TAP_TOKEN` (a fine-grained token that can push the tap) exists — it clones the tap, runs `scripts/update-cask.mjs "${GITHUB_REF_NAME}"` and commits only if something changed. Without the token the job prints one line and exits, so forks stay green. To do it by hand: `node scripts/update-cask.mjs v0.2.6 --cask ../homebrew-agentdeck/Casks/agentdeck.rb`.
- Test locally before submitting: `brew install --cask ./Casks/agentdeck.rb && brew uninstall --cask agentdeck && brew audit --new --cask agentdeck && brew style --fix --cask agentdeck`.

### Checklist for official `homebrew/cask`

1. Join the Apple Developer Program and create a **Developer ID Application** certificate.
2. Configure the secrets from *Code signing* above and push a signed tag; the workflow signs, notarizes and staples automatically.
3. Verify: `spctl -a -vvv -t install AgentDeck.app` returns `accepted`, and `codesign -dv --verbose=4` shows the Developer ID.
4. Meet the notability threshold (or argue the case in the PR), then open a PR with the DMG `sha256` and a passing `brew audit`.
5. Once merged, `brew install --cask agentdeck` works; later tags need the cask bumped (autobump follows it automatically because the URL is versioned).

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

Signing and notarization are configured through `APPLE_SIGNING_IDENTITY`, `APPLE_ID`, `APPLE_PASSWORD` and `APPLE_TEAM_ID` (plus `APPLE_CERTIFICATE`, `APPLE_CERTIFICATE_PASSWORD` and `KEYCHAIN_PASSWORD` in CI — see *Code signing*); `src-tauri/Entitlements.plist` already carries the JIT entitlements the Bun sidecar needs.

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
| Claude Code | `claude -p <text> --output-format stream-json --verbose --include-partial-messages --permission-mode default --mcp-config <per-turn config> --permission-prompt-tool mcp__agentdeck__approval` (or `--dangerously-skip-permissions` when 自动批准 is on) | Works end to end; streams incremental deltas, reports the real model through `meta`, and turns permission prompts into cards |
| Cursor Agent | `cursor-agent -p <text> --output-format stream-json --stream-partial-output --workspace <cwd>` | Adapter implemented; this account currently reports “No models available” |
| Codex | `codex exec --json --skip-git-repo-check <text>` | Adapter parses `item.completed` / `agent_message`; the CLI is installed here but logged out, so the UI marks it 未登录 and a turn returns the 401 hint |
| Qoder | `qoderclicn --acp` (ACP over stdio) | Real ACP client: handshake, streamed `session/update` chunks, permission requests answered from the 自动批准 switch |
| OpenCode | `opencode acp` (ACP over stdio) | Same ACP client. Neither CLI is installed on this machine, so both are verified against the mock agent in `scripts/mock-acp-agent.ts` |
| API-key direct | `POST <base>/chat/completions` or `POST <base>/v1/messages` (SSE) | Configured in Settings; `daemon/src/providers.ts` parses both SSE shapes, verified end to end against mock OpenAI and Anthropic servers, including cancellation |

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
10. ~~Approval bus over `session/request_permission`: a card in the window, answered on a second socket, refused on timeout or close.~~
11. ~~Per-request approvals for the Claude Code CLI: the hidden `--permission-prompt-tool` turns a permission prompt into an MCP tool, and the answer travels from the window back into the CLI.~~ (Codex and Cursor Agent still have no such channel.)
12. ~~ACP adapters (`initialize` → `session/new` → `session/prompt`, `session/update` events) for Qoder/OpenCode.~~
13. ~~Settings pane: API-key access to any OpenAI/Anthropic-compatible model, with a custom base URL and custom model ids.~~
14. ~~Task orchestration: goal → planner → queue dispatched across the available agents, one worktree per task, cancellable and persisted.~~ (Daemon and board are both wired up.)
15. ~~Local history import: read Claude Code / Codex / Cursor transcripts read-only and turn them into sessions you can keep talking to.~~
16. Homebrew. The personal tap works (`brew install --cask luzhaotian/agentdeck/agentdeck`, bumped by the `cask` job on every tag); official `homebrew/cask` still needs signing + notarization (see *Code signing*) and the notability threshold.
