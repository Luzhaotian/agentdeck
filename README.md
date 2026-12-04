# AgentDeck

[![CI](https://github.com/Luzhaotian/agentdeck/actions/workflows/ci.yml/badge.svg)](https://github.com/Luzhaotian/agentdeck/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-4bd6a8.svg)](LICENSE)

**简体中文** · [English](README.en.md)

给编码 Agent 用的指挥台：一个窗口里同时驱动 Claude Code、Codex、Cursor Agent、Qoder 和 OpenCode，随时切换模型，并且每一处改动都先看 diff 再落地。支持 **macOS、Windows 和 Linux**。

> 状态：早期原型，但核心链路是真的。Prompt 从真实的 CLI Agent（Claude Code）经 Bun sidecar 流式回到界面；会话与消息持久化在 SQLite 里；停止按钮会真的杀掉子进程；一个会话可以把另一个 Agent 的历史作为交接摘要带进来；`变更` 面板读的是 git 的真实工作区；任何会话都可以跑在自己的 git worktree 里，分支是 `agentdeck/run-*`。ACP Agent 的审批请求会变成一张卡片，在一轮执行途中就能回答；Qoder 与 OpenCode 的 ACP 适配器已经接入；CLI 后端仍然只有单一的「自动批准」开关。

## 截图

![按本机实际安装的执行器分组的会话](docs/session.png)

侧栏是探测结果，不是写死的列表：已安装的 CLI 会显示真实版本号；装了但没登录的 CLI 会挂一个黄色 **未登录** 标记，并且 `+` 被禁用；其余显示为灰色的「未检测到」。底部显示当前主机和探测到的执行器数量。

![Agent 所运行工作区的真实 git 变更](docs/changes.png)

![点击文件打开真实的统一 patch](docs/patch.png)

`变更` 标签会在 sidecar 的工作区里执行 `git status` / `git diff`：当前分支、领先/落后提交数、逐文件的增删行数，点开一个文件就能看到带颜色的统一 patch。

## 技术栈

- **外壳**：Tauri 2（Rust）—— macOS 原生 vibrancy（`NSVisualEffectMaterial::UnderWindowBackground`），Windows 用 Mica / Acrylic，Linux 回退到纯 CSS 玻璃拟态
- **界面**：React 19 + TypeScript + Vite 6 + Tailwind CSS v4，手写的玻璃拟态组件，图标来自 lucide
- **守护进程**：Bun 的 HTTP + WebSocket sidecar（`daemon/src/index.ts`），只监听 127.0.0.1 并做 token 鉴权
- **目标平台**：macOS 13+（arm64/x64）、Windows 10+（x64，NSIS）、Linux（x64，deb/AppImage）

## 架构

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

- Rust 外壳（`src-tauri/src/lib.rs`）用 `AGENTD_PORT=0` 启动 sidecar，读取 stdout 的第一行拿到 `{ port, token }`，再通过 `daemon_info` 命令暴露给前端，并在退出时杀掉子进程。
- sidecar 会监视自己的父进程 pid：一旦被重新挂到别的父进程下就自行退出，所以开发时反复重启也不会留下孤儿进程。
- `src/lib/daemon.ts` 每次 prompt 开一条短连接 WebSocket；收到的分片在 `src/App.tsx` 里追加到助手消息上。
- sidecar 从外壳继承 `AGENTD_CWD`（`src-tauri/src/lib.rs` 里的 `workspace_root()` 会向上找最近的 `package.json`），所以 Agent 改的是这个仓库，而不是 `src-tauri/`。

## 会话、交接与取消

- **持久化。** `bun:sqlite` 维护单份 JSON 快照（`snapshot` 表，固定行 id 1），位置在 `~/Library/Application Support/AgentDeck/agentdeck.db`，可用 `AGENTD_DB` 覆盖。界面启动时读一次，之后以 700 ms 防抖写入，重启后会话、消息和交接关系都能恢复。删掉这个文件就是一张空牌桌（已经没有种子数据了）。
- **分组侧栏。** 会话按执行器分组（Claude Code、Codex、Cursor Agent、Qoder、OpenCode），每组显示数量和一个 `+`；折叠模式下每组只留一个徽标和一个加号。组内按 今天 / 昨天 / 更早 分段，以每个会话的 `updatedAt` 计算；会话的第一条消息会成为标题。
- **交接。** `交接`（⇧⌘H）打开 `src/components/HandoffDialog.tsx`。导入会把另一个会话的记录挂到当前会话（`session.handoffs`）；切换到另一个 Agent 则会把消息复制进一个新会话并标记 `inheritedFrom`。两种方式最终都进入 `buildPrompt()`（`src/lib/context.ts`）：最近记录上限 14k 字符，每份交接摘要上限 2.6k 字符，因此每一轮都会重新带上相关上下文，而不依赖 CLI 自己的记忆。交接摘要读取的是**那个会话自己的**记录；当前会话只作为历史发送，当前请求只出现一次。
- **取消。** 停止按钮通过 socket 发送 `{type:"cancel"}`；sidecar 先 `SIGTERM` 子进程，2.5 秒后 `SIGKILL`，回一个 `done{cancelled:true}`；界面追加「已停止这一轮执行。」，同时保留已经收到的部分回答。
- **额度保护。** 如果 Agent 报出额度或鉴权失败，界面会显示一条带「交接」入口的横幅，而不是静默失败。

## `变更` 标签里的真实 git 变更

- sidecar 针对自己所在的工作区应答两种请求：`{type:"git",cwd?}` → `git-state`，`{type:"git-diff",cwd?,path}` → `git-diff`。另有 HTTP 孪生接口 `GET /git` 和 `GET /git/diff?path=` 方便用 curl 调试，但 WebView 走 socket，因为从 `localhost:1420` 向 `127.0.0.1:<port>` 发 `fetch` 属于跨域。
- `gitState()` 会执行 `rev-parse --show-toplevel`、`rev-list --left-right --count @{upstream}...HEAD`（领先/落后）、`git diff --numstat HEAD`（行数统计）和 `git status --porcelain=v1 -z --untracked-files=all`。未跟踪文件显示为 `A` 并带上真实行数；列表最多 1000 个文件（可用 `AGENTD_MAX_FILES` 调整），输入框底部读的是同一份数据。
- `gitDiff()` 对已跟踪文件返回 `git diff HEAD -- <path>`，对新文件返回 `git diff --no-index /dev/null <path>`，超过 80k 字符会被截断。
- 面板（`src/components/ContextPanel.tsx` 的第一块）显示分支、`N 个文件 · +x −y`、↑领先/↓落后，每个文件一行，点击后展开带颜色的统一 patch。输入框底部改成读同一数据源，不再是写死的 `2 files changed`。
- 点击处理是普通的 `onClick`；自动化发来的合成指针点击有时在可滚动面板里会落空，所以测试是通过无障碍树（`AXButton "M src/App.tsx +19 −2"`）来点这些行的。
- 新鲜度：会话空闲时每 15 秒轮询一次 `git-state`，让输入框底部的信息保持诚实；面板打开时每 8 秒重读一次，刚刚写过文件的一轮不用手动刷新就能看到。工作区干净时，面板会隐藏 `0 个文件` 的汇总，并明确说明没有改动。

## 隔离工作树

一个会话可以被「掐」到它自己的 git worktree 里，这样有风险的一轮永远不会动你正在坐着的那个分支。

- 输入框里的分支按钮（位于「交接」和「自动批准」之间）用来开关。开启时会发 `{type:"worktree-create",cwd}` → sidecar 先跑 `git rev-parse --show-toplevel`，再跑 `git worktree add -b agentdeck/run-<YYYYMMDD-HHMMSS> <path> HEAD`。会话保存 `{path, branch}`，之后每个 prompt 都以那个 `cwd` 运行 —— `meta` 事件会把它报回来，所以界面和 `变更` 面板都跟随工作树，而不是主检出。
- **工作树放在仓库外面**：`~/Library/Application Support/AgentDeck/worktrees/<repo>-run-…`（`appDataDir()`）。放进 `<repo>/.agentdeck` 看着更整洁，但 Vite 开发服务器会监听到新出现的 `index.html` / `tsconfig.json` 并强制整页重载，把 React 状态冲掉，刚建好的工作树也就丢了。`vite.config.ts` 出于同样的原因忽略了 `**/.agentdeck/**`。
- **干净工作区保护。** 关闭时发 `{type:"worktree-remove"}`；只要该工作树的 `git status --porcelain` 非空，sidecar 就拒绝执行，并返回「工作树里还有 N 个未提交的改动（…）。先提交或丢弃，再退出隔离。」，所以一次点击永远不会静默丢掉 Agent 的工作。工作区干净后，才会执行 `worktree remove --force`、`worktree prune` 和 `branch -D`。
- 已端到端验证：让 Agent 写一个文件，文件只出现在工作树里；重启后会话仍然指向它；工作区脏时退出被拒绝，提交后退出成功。

## 审批

这里有两种不同的情况，而只有其中一种能在执行途中回答。

### ACP Agent：真正按请求的审批

ACP Agent 会在执行途中发 `session/request_permission`，这是一对请求/响应 —— Agent 会挂起，直到被回答。守护进程把它作为 `permission` 事件转发给窗口并阻塞等待；窗口在输入框上方显示一张审批卡片，按钮就是 Agent 给出的选项（`允许 / allow_once`、`拒绝 / reject_once` …），答案通过**另一条短连接**以 `permission-reply` 发回。流式连接无法自己回答：它正卡在被挂起的那一轮里面。

几个从外部看不出来的细节：

- 待处理的请求存在守护进程全局的 map 里，而不是挂在 socket 上，因为回执来自另一条连接。
- 回执按事件和回执双方都携带的 **session id** 路由，而不只依赖守护进程本地的请求 id，所以两个会话同时挂起时各自拿到自己的答案。id 与 session 对不上的回执会被拒绝。
- 超过 180 秒无人回答视为拒绝；关闭窗口会拒绝它拥有的所有请求，所以挂起的一轮永远不会漏掉子进程。
- 卡片显示期间取消这一轮，会先拒绝请求，再取消这一轮。
- 打开「自动批准」时卡片不会出现：守护进程自己挑第一个 `allow_*` 选项。
- 两个方向都用 mock agent 验证过：允许 → `✓ 已允许：运行 ls -l` … `done(end_turn)`；拒绝 → `⚠️ 已拒绝：运行 ls -l` … `done(refusal)`（`scripts/approval-probe.ts`）。

### CLI 后端：只有一个显式开关

`claude -p` 没有在执行途中回答权限请求的通道，所以一轮跑起来时没有东西可点。输入框因此只有一个显式开关：

- **关（默认）。** CLI 以 `--permission-mode acceptEdits` 运行。文件编辑（`Write` / `Edit` 工具）和只读 Bash（`git log`、`git status`）放行；任何会修改状态的命令（`git add`、`git commit`、`touch`）都会被拒绝，Agent 只能告诉用户「提交操作被权限系统拦截了 … 需要你手动批准才能执行」。这是实测出来的，不是假设。
- **开（自动批准）。** 本次应用运行期间的每一轮都会带上 `--dangerously-skip-permissions`，于是 Bash、git 和测试都能真正执行。已端到端验证：打开开关后，一轮请求 `touch autoapprove-ok.txt && ls -l autoapprove-ok.txt` 返回了真实的 `ls` 输出（`-rw-r--r--@ 1 luzhaotian staff 0 Dec 3 22:46 autoapprove-ok.txt`），文件也确实存在于磁盘上。

这个开关是刻意不持久化的：每次新启动都会回到「只允许编辑」，因为它是唯一一个让 Agent 可以执行任意命令的设置，不应该被上一个窗口静默继承。对 ACP Agent 来说，它还兼任「对所有权限请求都回答允许」，所以卡片只在开关关闭时出现。

目前还缺的是给 CLI Agent 同样的卡片：这需要 Agent SDK 的 `canUseTool`（或 Codex 里类似的钩子）把执行途中的决定交还给我们。

## ACP Agent（Qoder / OpenCode）

`daemon/src/acp.ts` 是一个很小的 Agent Client Protocol 客户端：基于 stdio 的 JSON-RPC 2.0，一行一个对象。

```
initialize            -> protocolVersion, agentCapabilities, agentInfo
session/new {cwd}     -> sessionId
session/prompt {sessionId, prompt:[{type:"text",text}]} -> {stopReason}
session/update        <- agent_message_chunk / tool_call (streamed into the chat)
session/request_permission <- answered by the window (a card) or by 自动批准
session/cancel        -> stop the turn
```

因为 `session/request_permission` 是一对真正的请求/响应，ACP Agent 是第一个能让审批决定在执行途中真正传回 CLI 的地方：请求会变成窗口里的卡片（见 [审批](#user-content-审批)），而打开「自动批准」时则由守护进程自己回答。

守护进程处理一轮时，总是新起一个 Agent 进程和一次新的 `session/new`，然后把组装好的 prompt（会话记录 + 交接 + 当前输入）一次发过去。这样行为与 CLI 适配器保持一致，代价是暂时还没有复用 Agent 自己的会话记忆；`session/load` 是后续工作。

在没装 Qoder/OpenCode 的情况下完成的验证：

- `scripts/mock-acp-agent.ts` 实现了服务端的最小集合（`session/update` 分片、一个权限请求、`session/cancel`）。
- `bun scripts/acp-selfcheck.ts` 通过真实客户端驱动它：批准 → `end_turn` + `权限已允许`；拒绝 → `refusal` + `权限被拒绝`。
- `bun scripts/approval-probe.ts` 对着运行中的 sidecar 驱动审批总线：允许、拒绝，以及两个会话同时挂起、按 session id 分别回答（CI 在 macOS 和 Linux 上跑它）。
- sidecar 接受 `AGENTD_BIN_<AGENT>` 作为测试钩子（`AGENTD_BIN_OPENCODE=$PWD/scripts/mock-acp`），所以即使没装 CLI，整个应用也能跑一轮 ACP。
- 轮次级检查：打开「自动批准」时这一轮会流式输出并结束于 `stopReason=end_turn`；关闭时结束于 `refusal`；取消一轮慢任务会返回 `done{cancelled:true}`，并且不留下 Agent 进程。

## 目录结构

```
agentdeck/
├── src/                 React 界面（组件、玻璃拟态样式、data.ts 里的 Agent 元数据）
├── src/lib/daemon.ts    sidecar 的 WebSocket 客户端
├── daemon/src/index.ts  Bun sidecar：/health + WS prompt 流 + CLI 适配器
├── src-tauri/           Rust 外壳、vibrancy、sidecar 监管、打包配置
├── scripts/             build-sidecar.sh、make-icon.py
└── vite.config.ts       开发服务器，监听 :1420
```

## CI 与发布

`.github/workflows/ci.yml` 在每次 push 到 `main` 和每个 PR 时运行，共三个 job：

1. **web** —— `npm ci`、`npm run build`（`tsc --noEmit` 加 Vite 打包）以及 `npm run typecheck:daemon`（通过 `tsconfig.daemon.json` 用 `@types/bun` 检查 sidecar 的 TypeScript），并上传 `dist`。
2. **sidecar** —— 矩阵覆盖 `ubuntu-latest`、`macos-latest`、`windows-latest`：用 Bun 为本机编译 `daemon/src/index.ts`，启动它，断言 `/health` 有应答、带 bearer token 时 `/agents` 返回探测列表、不带 token 时返回 **401**。然后对 mock agent 跑两项协议检查：`bun scripts/acp-selfcheck.ts`（ACP 客户端的允许/拒绝路径）和 `bun scripts/approval-probe.ts`（审批总线，包括两个会话同时挂起，以及回执按 session 而不是过期 id 路由）。启动与检查刻意放在同一个步骤里：sidecar 在父进程消失后就会退出，所以它活不到下一个步骤。mock 通过 `AGENTD_BIN_OPENCODE=$PWD/scripts/mock-acp` 接入。
3. **rust** —— 在 `src-tauri` 上跑 `cargo check --all-targets`，矩阵覆盖 macOS、Windows 和 Ubuntu 22.04（预装了 Qt/WebKitGTK 开发包），并先构建 Tauri 将要打包的 sidecar。

`.github/workflows/release.yml` 在推送 `v*` 标签时运行，构建四个目标 —— macOS arm64、macOS x64（在 arm64 runner 上交叉编译，免得为了最后一个 Intel 镜像排上几个小时）、Windows x64（NSIS + MSI）和 Linux x64（deb + AppImage + rpm）—— 并把各自的安装包附加到 GitHub Release。它们全部**未签名**：macOS 需要 Apple Developer ID 才能过 Gatekeeper，Windows 需要代码签名证书才能过 SmartScreen。

macOS 首次打开的正确姿势（新版系统的拦截弹窗里**只有「完成」和「移到废纸篓」**，没有「打开」）：

1. 在「系统设置 → 隐私与安全性」里点「仍要打开」，macOS 15+ 还要求在该页面输入密码确认；
2. 若仍被拦，执行 `xattr -dr com.apple.quarantine /Applications/AgentDeck.app`；
3. 实在不行绕开 LaunchServices：`open -a /Applications/AgentDeck.app`。

另外 **Apple Silicon 必须下载 `aarch64.dmg`**：`x64.dmg` 里是纯 `x86_64` 二进制，依赖 Rosetta 2，没装 Rosetta 时进程会静默退出、不显示窗口。Windows 则点「更多信息 → 仍要运行」。

- **发布说明放在 `RELEASE_NOTES.md`。** workflow 通过 `actions/github-script` 渲染它（只替换 `{{tag}}` 占位符），再把结果交给 `tauri-action`，这样发布说明就能像普通文件一样编辑。
- **预发布由标签决定**：标签里带连字符（`v0.2.2-rc1`、`v0.3.0-beta.2`）会被标记为 *Pre-release*；纯 `v1.2.3` 则是正式发布。要把一个构建转正，不需要改 workflow。

```bash
git tag v0.2.1 && git push origin v0.2.1     # 触发四个目标的发布任务
```

## 跨平台说明

sidecar 和 Rust 外壳都在运行时做适配，而不是假设 POSIX：

- **Sidecar 文件名。** `scripts/build-sidecar.sh` 把当前主机（或显式的 `AGENTD_TARGET`）映射到 Bun target，并写出 `src-tauri/binaries/agentd-<triple>` —— Windows 上带 `.exe`。Rust 外壳在编译期推导出同一个 triple（`src-tauri/src/lib.rs` 里的 `host_triple()`），并回退到 `agentd[.exe]`。
- **数据目录。** 会话文件在 macOS 上是 `~/Library/Application Support/AgentDeck/agentdeck.db`，Windows 上是 `%APPDATA%\\AgentDeck`，Linux 上是 `$XDG_DATA_HOME/AgentDeck`（或 `~/.local/share/AgentDeck`）；`AGENTD_DB` 可以覆盖这三者。
- **查找 CLI。** GUI 启动在任何平台上都只继承一个极简的 `PATH`，所以 `ensurePath()` 会合并常见工具链目录（Homebrew、`~/.local/bin`、`~/.bun/bin`、`%APPDATA%\\npm`、`WindowsApps`、`scoop\\shims` 等），并在 POSIX 上向登录 shell 询问其余部分。`Bun.which()` 在启动时就快照了 `PATH`，所以每次查找都要显式传入刷新后的值。
- **Windows 启动器。** `claude`、`codex` 等通常以 `.cmd` shim 的形式发布，`CreateProcess` 无法直接启动它们；`execArgv()` 会把这类调用转到 `cmd.exe /d /s /c`。守护进程以 `CREATE_NO_WINDOW` 启动，所以每次启动不会闪一个控制台窗口。
- **窗口材质。** macOS 用 vibrancy，Windows 先试 Mica、失败则回退 Acrylic，Linux 保留 CSS 玻璃拟态。

## 运行

前置条件：Node 22+、Bun 1.3+、Rust（stable）。有 Xcode 命令行工具就够了。

```bash
npm install
npm run daemon:build   # bun compile -> src-tauri/binaries/agentd-<triple>
npm run tauri dev      # 原生窗口
```

纯浏览器预览（没有 sidecar，所以探测不到执行器，也拿不到 git 状态）：

```bash
npm run dev            # http://localhost:1420
```

只跑 sidecar，方便手动试协议：

```bash
npm run daemon:dev     # 打印 {"event":"listening","port":…,"token":…}
```

如果没装 Rust：

```bash
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal
source "$HOME/.cargo/env"
```

## 构建

```bash
npm run build          # 类型检查 + vite 打包
npm run daemon:build   # bun compile -> src-tauri/binaries/agentd-<triple>
npm run tauri build    # macOS: .app/.dmg；Windows: .exe/.msi；Linux: .deb/.AppImage
```

`src-tauri/binaries/` 在 gitignore 里；`tauri build` 之前要先跑 `npm run daemon:build`（`externalBin` 项期待的是 `binaries/agentd-<triple>`）。也可以从别的平台交叉编译 sidecar，因为 Bun 能产出其他平台的二进制：`AGENTD_TARGET=x86_64-pc-windows-msvc npm run daemon:build`。

签名与公证通过 `APPLE_SIGNING_IDENTITY`、`APPLE_ID`、`APPLE_PASSWORD` 和 `APPLE_TEAM_ID` 配置；`src-tauri/Entitlements.plist` 已经带了 Bun sidecar 需要的 JIT 权限。

## 探测到的执行器

侧栏不再是写死的列表。启动时 —— 以及之后每 60 秒 —— 界面会向 sidecar 发 `{type:"agents"}`（HTTP 孪生接口：`GET /agents`，需要 bearer token），由 sidecar 去探测真实机器：

- `Bun.which()` 解析每个二进制（`claude`、`codex`、`cursor-agent`、`qoderclicn`/`qoder`、`opencode`）；找不到的会收进灰色的「未检测到」行，不能用来新建会话。
- `<binary> --version` 给出显示在组名旁边的版本号（title 属性里带绝对路径）。
- 登录探测决定这个执行器能否真正运行：`codex login status` 现在输出 `Not logged in`，所以 Codex 显示黄色 **未登录** 标记，`+` 被禁用，提示为「Codex 未登录」。Cursor 是刻意**不做**登录探测的 —— `cursor-agent status` 可能触发交互式登录，甚至会打开浏览器。
- 结果缓存 5 秒（`detectAgentsCached()`），并且并发调用共享同一次探测，所以轮询不会在每次按键时都起一堆子进程。
- `data.ts` 只保留静态的展示元数据（名称、徽标、每个 CLI 的模型 id）。演示会话和预置消息都已删除，升级时会丢掉旧版本写进 SQLite 的 `s1`–`s6` 行。

适配器失败时会翻译成可读的信息，而不是倾倒原始 CLI 噪音：`explainError()` 会去掉 `Reading additional input from stdin...` 这一行，并把鉴权失败变成「Codex 未通过鉴权（401）。先在终端运行对应的 login 命令（如 `codex login`）再试。」

## 后端

| UI 里的 Agent | sidecar 命令 | 备注 |
| --- | --- | --- |
| Claude Code | `claude -p <text> --output-format stream-json --verbose --include-partial-messages --permission-mode acceptEdits`（打开自动批准时换成 `--dangerously-skip-permissions`） | 端到端可用；流式输出增量，并通过 `meta` 回报真实模型 |
| Cursor Agent | `cursor-agent -p <text> --output-format stream-json --stream-partial-output --workspace <cwd>` | 适配器已实现；这个账号目前报「No models available」 |
| Codex | `codex exec --json --skip-git-repo-check <text>` | 适配器解析 `item.completed` / `agent_message`；本机装了但这个 CLI 未登录，所以界面标记为未登录，一轮请求会返回 401 提示 |
| Qoder | `qoderclicn --acp`（基于 stdio 的 ACP） | 真实 ACP 客户端：握手、流式 `session/update` 分片，权限请求由「自动批准」开关回答 |
| OpenCode | `opencode acp`（基于 stdio 的 ACP） | 同一个 ACP 客户端。本机两个 CLI 都没装，所以只用 `scripts/mock-acp-agent.ts` 里的 mock agent 验证过 |
| API Key 直连 | — | 已从侧栏移除；预留给自定义供应商表单（Base URL + key） |

两个值得知道的坑：

- 顶栏显示的是 Agent 在 `init` 事件（`meta`）里自报的模型，所以一个以 `claude-sonnet-4.5` 开始的会话可能显示 `deepseek-v4-pro` —— 那是本地 Claude Code 背后真正的模型。只有当自报的 id 存在于选择器的 `cliModels` 映射里时才会传 `--model`，所以未知 id 就意味着「让 CLI 自己决定」。
- `Bun.spawn` 必须传 `stdin: "ignore"`。sidecar 的 stdin 是 Tauri 交给它的那根管道，继承 stdin 会让 `claude -p` 一直等 EOF，那一轮就永远结束不了。

## 路线图

1. ~~从外壳启动 sidecar，随机端口 + 每次启动的 token，流式进界面。~~
2. ~~把模型选择器映射到真实的 CLI 模型 id，并显示 Agent `init` 事件自报的模型。~~
3. ~~真实的会话存储（基于 `bun:sqlite`）以及轮次边界上的交接。~~
4. ~~杀掉子进程并保留部分回答的取消按钮。~~
5. ~~基于 git 的 diff/审阅面板（真实的 `git status`/`git diff`、可点击 patch、实时输入框底栏）。~~
6. ~~真实的执行器探测（PATH + 版本 + 登录探测）取代写死的侧栏。~~
7. ~~跨平台构建：Windows 和 Linux sidecar、CI 矩阵，以及四个目标的发布产物。~~
8. ~~每个会话独立的 git worktree 加干净工作区保护，建在仓库外面以免开发工具导致窗口重载。~~
9. ~~可选的「自动批准」开关，让 Agent 真正能跑 Bash/git/测试；每次启动默认关闭。~~
10. ~~基于 `session/request_permission` 的审批总线：窗口里的卡片，在第二条 socket 上回答，超时或关窗即拒绝。~~（仅 ACP Agent；CLI 后端仍需 `canUseTool`。）
11. ~~Qoder/OpenCode 的 ACP 适配器（`initialize` → `session/new` → `session/prompt`，`session/update` 事件）。~~
12. 签名、公证、staple，发布 DMG 和 Homebrew cask。