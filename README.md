# AgentDeck

[![CI](https://github.com/Luzhaotian/agentdeck/actions/workflows/ci.yml/badge.svg)](https://github.com/Luzhaotian/agentdeck/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-4bd6a8.svg)](LICENSE)

**简体中文** · [English](README.en.md)

给已经付费的 CLI 订阅一个共享的会话层：同一会话随时换执行器，上下文接得住，审批和改动看得见。

AgentDeck 是一个桌面窗口，驱动本机已装的 Claude Code、Codex、Cursor Agent、Qoder 和 OpenCode。它不重写 Agent 的循环：每一轮仍是真实的 CLI 进程，AgentDeck 负责会话、流式显示、交接、审批、git 变更和恢复。支持 macOS、Windows、Linux。

## 截图

![侧栏是按本机探测到的执行器分组的](docs/session.png)

![Claude Code 请求执行命令时的审批卡片](docs/approval.png)

![Agent 工作区的真实 git 变更与统一 patch](docs/changes.png)

![导入本机历史：别的 CLI 在这个工作区写下的对话](docs/history.png)

## 快速开始

前置：Node 22+、Bun 1.3+、Rust stable，以及至少一个本地 CLI（`claude` / `codex` / `cursor-agent` / `qoderclicn` / `opencode`）。

```bash
git clone git@github.com:Luzhaotian/agentdeck.git
cd agentdeck
npm install
npm run daemon:build   # 编译 sidecar 到 src-tauri/binaries/agentd-<triple>，改了 daemon/ 要重跑
npm run tauri dev      # 编译 Rust 并打开原生窗口
```

窗口出现后左下角显示 `agentd 0.2.7`，侧栏列出发掘到的执行器。也可以单独跑 sidecar：

```bash
npm run daemon:dev     # 打印 {"event":"listening","port":…,"token":…}
curl -s 127.0.0.1:<port>/health   # {"ok":true,"version":"0.2.7","db":true}
```

### 改了哪里要做什么

| 改动的目录 | 需要的动作 |
| --- | --- |
| `src/`（React 界面） | 什么都不用做，Vite 热更 |
| `daemon/`（sidecar） | `npm run daemon:build`，然后**重启** `npm run tauri dev` |
| `src-tauri/`（Rust） | `tauri dev` 会自己重编译并重启窗口 |

### 校验与测试

```bash
npm test               # bun test tests：43 个用例，6 个文件，约 13 秒
npm run check          # tsc --noEmit + vite build + daemon 的类型检查
npm run acp:selfcheck  # 真 ACP 客户端 vs scripts/mock-acp
npm run format:check   # prettier --check .
```

### 环境变量

| 变量 | 作用 |
| --- | --- |
| `AGENTD_PORT` / `AGENTD_TOKEN` | sidecar 监听端口（默认 0 随机）与鉴权 token |
| `AGENTD_DB` | SQLite 快照路径，默认 macOS `~/Library/Application Support/AgentDeck/agentdeck.db` |
| `AGENTD_DATA` | 覆盖应用数据目录（库、工作树、MCP 配置都在其下） |
| `AGENTD_CWD` | 会话默认工作目录（由 Rust 外壳设置） |
| `AGENTD_WORKSPACE` | 覆盖 Rust 外壳推导出的工作区根目录 |
| `AGENTD_HISTORY_ROOT` | 覆盖导入本机历史的根（测试 / 隔离实例用） |
| `AGENTD_BIN_<AGENT>` | 把某个执行器指向别的可执行文件，例如 `AGENTD_BIN_OPENCODE=$PWD/scripts/mock-acp` |
| `AGENTD_MAX_FILES` | git 变更列表的文件上限，默认 1000 |

## 能做什么

- **一个窗口，真实 CLI。** 侧栏按探测到的执行器分组：`claude`、`codex`、`cursor-agent`、`qoderclicn`/`qoder`、`opencode`。每组显示真实版本号；没登录的挂「未登录」并禁用 `+`，没装的收进灰色「未检测到」。探测结果缓存在 sidecar 里，每 60 秒刷新。
- **会话。** 快照（会话、消息、交接关系、当前打开哪一条）存在 `bun:sqlite` 的 `snapshot` 表里，700 ms 防抖写入。每个会话可改名、删除（两次确认），侧栏分组可折叠并记住折叠状态；⌘K 搜索。
- **流式输出与取消。** 一轮的输出从一个 WebSocket 流式进入聊天区；停止按钮发 `{type:"cancel"}`，sidecar 先 `SIGTERM`，2.5 秒后 `SIGKILL`，保留已经收到的部分回答，并结束这一轮。
- **交接。** `交接`（⇧⌘H）把别的会话的记录作为摘要挂到当前会话，或者把整个会话切给另一个执行器。每轮 prompt 都由 `buildPrompt()` 拼出来：最近记录上限 14,000 字符，每份交接摘要 2,600 字符。上下文不依赖 CLI 自己的记忆。
- **审批。** ACP Agent（Qoder / OpenCode）的 `session/request_permission` 会变成输入框上方的一张卡片，可以在一轮途中回答；Claude Code 用隐藏的 `--permission-prompt-tool` 把权限提示变成 MCP 工具，同样回到这张卡片。超时 180 秒、关窗、取消都会按拒绝处理。还有一枚不持久化的「自动批准」开关（本次运行有效），打开后不再询问，直接放行。
- **变更。** 右侧「变更」标签读的是真实的 `git status` / `git diff`：分支、领先/落后、逐文件增删行数，点开一个文件看统一 patch。会话空闲时每 15 秒、面板打开时每 8 秒刷新。
- **隔离工作树。** 任意会话可以在自己的 git worktree 里跑（分支 `agentdeck/run-*`，目录放在仓库外的应用数据目录）。工作树有未提交改动时拒绝退出，不会静默丢东西。
- **导入本机历史。** 只读解析这个工作区里 Claude Code、Codex、Cursor 已经写下的对话，可以「导入为会话」，也可以「带进当前会话」（作为下一轮交接摘要）。
- **一个窗口，一个 agentd。** 单实例插件；每个数据库一个守护进程（pid 锁）；`daemon_info` 失败不缓存，断连时界面每 2.5 秒重试并可手动重试，sidecar 死掉后 Rust 外壳会重新拉起。

## 架构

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

- Rust 外壳（`src-tauri/src/lib.rs`）以 `AGENTD_PORT=0` 启动 sidecar，从 stdout 第一行拿到 `{ port, token }`，通过 `daemon_info` 命令暴露给前端，退出时杀掉子进程。
- sidecar 只监听 127.0.0.1 并做 token 鉴权；它监视父进程 pid，父进程没了就自行退出。
- `daemon/src/acp.ts` 是一个很小的 ACP 客户端（JSON-RPC 2.0 over stdio）：`initialize` → `session/new`（或 `session/load`）→ `session/prompt`，`session/update` 的文本分片流进聊天区。
- 每轮都新起一个 Agent 进程；守护进程在内存里记住「Deck 会话 + 执行器 + cwd」上次的 ACP sessionId，下一轮先 `session/load`，失败就回落到 `session/new` 并在聊天里说明。

## 执行器

| 执行器 | 命令 | 说明 |
| --- | --- | --- |
| Claude Code | `claude -p <text> --output-format stream-json --verbose --include-partial-messages --permission-mode default --mcp-config … --permission-prompt-tool mcp__agentdeck__approval` | 端到端可用；权限提示变成卡片；打开自动批准时用 `--dangerously-skip-permissions` |
| Codex | `codex exec --json --skip-git-repo-check <text>` | 解析 `item.completed` / `agent_message`；没有逐条审批通道 |
| Cursor Agent | `cursor-agent -p <text> --output-format stream-json --stream-partial-output --workspace <cwd>` | 适配器已实现；没有逐条审批通道 |
| Qoder | `qoderclicn --acp` | 真实 ACP 客户端；本机未安装时用 `scripts/mock-acp` 验证 |
| OpenCode | `opencode acp` | 同上 |

## 目录结构

```
agentdeck/
├── src/                 React 界面（组件、玻璃拟态样式、data.ts 里的 Agent 元数据）
├── src/lib/daemon.ts    sidecar 的 WebSocket 客户端
├── daemon/src/index.ts  Bun sidecar：/health、WS 协议、执行器适配器
├── daemon/src/acp.ts    ACP 客户端（JSON-RPC over stdio）
├── daemon/src/history.ts  只读解析 Claude Code / Codex / Cursor 的 transcript
├── daemon/src/permission-mcp.ts  Claude Code 的权限提示 MCP 工具
├── src-tauri/           Rust 外壳、vibrancy、sidecar 监管、打包配置
├── scripts/             build-sidecar.sh、mock-acp、acp-selfcheck.ts 等
└── tests/               bun test 的端到端用例（真 daemon 进程）
```

## 测试

测试跑的是真实的 daemon 进程：`startDaemon()` 用 `Bun.spawn` 起 `daemon/src/index.ts`，`AGENTD_PORT=0` 拿随机端口，`AGENTD_DB` / `AGENTD_DATA` 指向临时路径，再从 stdout 的 `{"event":"listening"}` 握手拿端口和 token，用 WebSocket 客户端说协议。

| 文件 | 覆盖 |
| --- | --- |
| `tests/context.test.ts` | 交接摘要与历史预算、`buildPrompt` 拼装、配额错误识别 |
| `tests/daemon-basics.test.ts` | 握手、鉴权、HTTP、快照往返与重启恢复、`/agents`、git 状态与 patch、审批回执、空转取消 |
| `tests/daemon-prompt.test.ts` | mock CLI 的流式输出、工作树覆盖 cwd、取消真的杀进程、401 提示 |
| `tests/daemon-worktree.test.ts` | 工作树建在仓库外、非 git 仓库拒绝、脏树拒绝退出、干净后删除 |
| `tests/history.test.ts` | 三个来源的目录编码、slash / sidechain 过滤、Cursor 载荷剔除、越界 id 拒绝、WS 往返 |
| `tests/acp-session.test.ts` | ACP `session/load` 恢复、回落 `session/new` 的提示、不串会话 |

UI 层没有自动化测试：界面在 WebView 里，目前靠手工操作 + 截图核对。

## CI 与发布

`.github/workflows/ci.yml` 在 push 到 `main` 和 PR 时运行五个 job：**web**（`npm ci`、`npm run build`、daemon 类型检查、`format:check`）、**tests**（`bun test tests`）、**commitlint**（只检查本次 push / PR 引入的提交）、**sidecar**（macOS / Linux / Windows 矩阵：编译、启动、断言 `/health`、带 token 的 `/agents`、无 token 的 401）、**rust**（macOS / Linux / Windows 矩阵编译 Tauri 壳）。

`.github/workflows/release.yml` 在 `v*` tag 上跑四个目标，产出九样安装包（macOS arm64 / x64 的 dmg 与 app.tar.gz、Windows exe 与 msi、Linux deb / rpm / AppImage）。发版说明来自 `RELEASE_NOTES.md`；标签里带连字符则是 pre-release。

安装包当前**没有签名、没有公证**（没有 Apple Developer ID）。macOS 首次打开若被拦：

```bash
xattr -dr com.apple.quarantine /Applications/AgentDeck.app
```

下载见 [Releases](https://github.com/Luzhaotian/agentdeck/releases)。也可以走自建 Homebrew tap：

```bash
brew trust luzhaotian/agentdeck
brew install --cask luzhaotian/agentdeck/agentdeck
```

## 已知限制

- Codex 与 Cursor Agent 没有回合中途的权限回传通道，只有全局的「自动批准」开关；要精确控制权限请在终端里跑。
- ACP 的 `session/load` 只在交互式会话中实现，缓存只在内存里（重启守护进程后从 `session/new` 开始）；Qoder / OpenCode 没有真机验证，只有 mock。
- UI 层没有自动化测试。
- 安装包未签名未公证；Linux / Windows 尚未逐项手工走查。
- 应用只读自己的 SQLite；别的 CLI 的记录要显式通过「导入本机历史」读入（只读，不改原文件）。

## 提交约定

提交信息使用 Conventional Commits 类型 + 中文描述，例如 `feat(daemon): 会话切换后同步模型标签`。可用 type：feat / fix / docs / style / refactor / perf / test / build / ci / chore / revert。`.husky/pre-commit` 跑 lint-staged（prettier），`.husky/commit-msg` 跑 commitlint。详细规则在 `commitlint.config.mjs`。
