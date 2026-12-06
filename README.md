# AgentDeck

[![CI](https://github.com/Luzhaotian/agentdeck/actions/workflows/ci.yml/badge.svg)](https://github.com/Luzhaotian/agentdeck/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-4bd6a8.svg)](LICENSE)

**简体中文** · [English](README.en.md)

给编码 Agent 用的指挥台：一个窗口里同时驱动 Claude Code、Codex、Cursor Agent、Qoder 和 OpenCode，随时切换模型，并且每一处改动都先看 diff 再落地。支持 **macOS、Windows 和 Linux**。

> 状态：早期原型，但核心链路是真的。Prompt 从真实的 CLI Agent（Claude Code）经 Bun sidecar 流式回到界面；会话与消息持久化在 SQLite 里；停止按钮会真的杀掉子进程；一个会话可以把另一个 Agent 的历史作为交接摘要带进来；`变更` 面板读的是 git 的真实工作区；任何会话都可以跑在自己的 git worktree 里，分支是 `agentdeck/run-*`。审批请求会变成一张卡片，在一轮执行途中就能回答 —— ACP Agent（Qoder / OpenCode）和 Claude Code CLI 都是如此；还有一枚全局「自动批准」开关用于无人值守。Codex 与 Cursor Agent 仍是整体策略。

## 截图

![按本机实际安装的执行器分组的会话](docs/session.png)

侧栏是探测结果，不是写死的列表：已安装的 CLI 会显示真实版本号；装了但没登录的 CLI 会挂一个黄色 **未登录** 标记，并且 `+` 被禁用；其余显示为灰色的「未检测到」。底部显示当前主机和探测到的执行器数量。

![Claude Code 请求执行命令时的审批卡片](docs/approval.png)

Claude Code 想要跑一条命令时不会直接执行，也不会被静默拒绝：它先弹出一张卡片，你点「允许这一条」命令才真正执行，「拒绝」则让模型知道这一步被否了。

![任务看板：目标拆成任务后各自在自己的工作树里跑](docs/tasks.png)

右侧「任务」标签是编排队列：一个目标拆成几条任务，各自跑在独立的 `agentdeck/run-*` 工作树里；虚线徽标是已合并，失败的行可以清理工作树。

![Agent 所运行工作区的真实 git 变更](docs/changes.png)

![点击文件打开真实的统一 patch](docs/patch.png)

`变更` 标签会在 sidecar 的工作区里执行 `git status` / `git diff`：当前分支、领先/落后提交数、逐文件的增删行数，点开一个文件就能看到带颜色的统一 patch。

![导入本机历史：别的 CLI 在这个工作区写下的对话](docs/history.png)

「导入本机历史」把 Claude Code / Codex / Cursor 已经写下的对话读出来（只读），可以多选导入成普通会话，之后接着在这里说下一句；已经导入过的会标上「已导入」，再点只是切过去，不会重复。

## 快速启动

前置：Node 22+、Bun 1.3+、Rust（stable，`rustup` 装一次即可）、以及至少一个本地 CLI（`claude` / `codex` / `cursor-agent`，没有也能用 API Key 直连）。

```bash
git clone git@github.com:Luzhaotian/agentdeck.git
cd agentdeck
npm install
npm run daemon:build   # 编译 sidecar 到 src-tauri/binaries/agentd-<triple>，只需一次（改了 daemon/ 要重跑）
npm run tauri dev      # 编译 Rust 并打开原生窗口
```

窗口出现后左下角显示 `agentd 0.2.6`、侧栏列出发掘到的执行器，就说明 sidecar 起来了。想确认 sidecar 本身，也可以单独看它：

```bash
npm run daemon:dev     # 前台跑 sidecar，打印 {"event":"listening","port":…,"token":…}
curl -s 127.0.0.1:<port>/health   # {"ok":true,"version":"0.2.6","db":true}
```

### 启动前 / 卡住时检查

```bash
pgrep -fl 'agentd-|tauri dev'          # 有没有上一轮没退干净的进程
lsof -nP -iTCP:1420 -sTCP:LISTEN       # Vite 的端口是否被占（strictPort，占了会直接失败）
git status --porcelain                 # 工作区干净时的 git 面板才是可信的
```

`tauri dev` 只在一块屏幕上开一个窗口；再启动第二个实例会被单实例插件吞掉（只把已有窗口提到前台），不会起第二个 `agentd`。

### 改了哪里要做什么

| 改动的目录 | 需要的动作 |
| --- | --- |
| `src/`（React 界面） | 什么都不用做，Vite 热更；偶尔整页重载属正常 |
| `daemon/`（sidecar） | `npm run daemon:build`，然后**重启** `npm run tauri dev`（窗口不会自动换 sidecar） |
| `src-tauri/`（Rust） | 什么都不用做，`tauri dev` 会自己重编译并重启窗口 |
| `.github/`、`*.md`、`daemon/`、`src-tauri/` | 已在 Vite watcher 的忽略列表里，改它们不会触发整页重载（重载会打断进行中的回合） |

### 可覆盖的环境变量

| 变量 | 作用 |
| --- | --- |
| `AGENTD_PORT` | sidecar 监听端口，默认 `0`（随机）；`tauri dev` 会自己分配 |
| `AGENTD_DB` | 数据库路径，默认 macOS `~/Library/Application Support/AgentDeck/agentdeck.db` |
| `AGENTD_TOKEN` | 覆盖随机 token（手动 curl 时方便） |
| `AGENTD_WORKSPACE` | 覆盖工作区根目录，默认从当前目录向上找 `package.json` |
| `AGENTD_BIN_OPENCODE` / `AGENTD_BIN_QODER` | 把某个执行器指向别的可执行文件（用 `scripts/mock-acp` 演示 ACP 时用） |

```bash
# 例：用 mock ACP Agent 试审批卡片，不依赖真装 OpenCode
AGENTD_BIN_OPENCODE=$PWD/scripts/mock-acp npm run tauri dev
```

### 校验与测试

```bash
npm run check          # tsc --noEmit + vite build + daemon 的类型检查
npm run acp:selfcheck  # 真 ACP 客户端 vs scripts/mock-acp，验证 initialize/session/prompt/审批/取消
```
## 提交约定

提交信息用 Conventional Commits 的类型 + 中文描述，例如：

```text
feat(daemon): 会话切换后同步模型标签
fix(ui): 停止按钮在流式输出中途失效
docs: 补充 Windows 上的安装步骤
```

| type | 用在哪里 |
| --- | --- |
| `feat` | 新功能 |
| `fix` | 修 bug |
| `docs` | 只改文档 |
| `style` | 格式化、空白，不改逻辑 |
| `refactor` | 重构，不改外部行为 |
| `perf` | 性能 |
| `test` | 测试 |
| `build` | 构建系统、依赖 |
| `ci` | CI 配置 |
| `chore` | 杂项（发版、脚手架） |
| `revert` | 回滚 |

规则写在 `commitlint.config.mjs` 里：type 必须是上表之一（小写），描述必须含中文（发版号 `chore(release): v0.2.6` 例外），以 `。` 结尾会被拒，标题最多 100 字。

### 两个钩子

- `pre-commit`：`lint-staged` 只对本次暂存的文件跑 `prettier --write`，格式化结果自动加进这次提交；TypeScript 类型检查和构建仍然靠 `npm run check`，不进钩子（太慢）。
- `commit-msg`：`commitlint` 校验提交信息，不合格直接拒绝提交。

钩子是 `husky` 装的，`npm install` 时由 `prepare` 脚本自动装好。想手动跑：

```bash
npm run format          # prettier --write .
npm run format:check    # prettier --check .（CI 里跑的就是这个）
echo 'feat: 一句话' | npx commitlint   # 单条试格式
```

CI 的 `Commit messages` 任务只检查这次 push / PR 引入的提交（`git log <base>..HEAD`），历史提交不受影响，也不会为了合规去改写历史。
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
- **分组侧栏。** 会话按执行器分组（Claude Code、Codex、Cursor Agent、Qoder、OpenCode），每组显示数量和一个 `+`；折叠模式下每组只留一个徽标和一个加号。组内按 今天 / 昨天 / 更早 分段，以每个会话的 `updatedAt` 计算；会话的第一条消息会成为标题。鼠标悬停会话行会露出两个按钮：铅笔改名（也可以双击标题）、垃圾桶删除（第一次点击变成「删除？」，再点一次才真删，删除会连同聊天记录一起清掉；删的是正在跑的会话时先取消那一轮）。搜索框按 ⌘K 聚焦，没有匹配时会提示按 Esc 清空。改名时输入框会把旧名字整体选中，直接打字就是替换。每个分组的标题本身就是折叠按钮（名字前的箭头会转成朝右），折叠状态记在 `localStorage` 的 `agentdeck.groups.folded` 里，重开窗口还在；搜索时折叠会被忽略，命中项照样展开显示，否则会出现「搜到了却看不见」。
- **交接。** `交接`（⇧⌘H）打开 `src/components/HandoffDialog.tsx`。导入会把另一个会话的记录挂到当前会话（`session.handoffs`）；切换到另一个 Agent 则会把消息复制进一个新会话并标记 `inheritedFrom`。两种方式最终都进入 `buildPrompt()`（`src/lib/context.ts`）：最近记录上限 14k 字符，每份交接摘要上限 2.6k 字符，因此每一轮都会重新带上相关上下文，而不依赖 CLI 自己的记忆。交接摘要读取的是**那个会话自己的**记录；当前会话只作为历史发送，当前请求只出现一次。
- **取消。** 停止按钮通过 socket 发送 `{type:"cancel"}`；sidecar 先 `SIGTERM` 子进程，2.5 秒后 `SIGKILL`，回一个 `done{cancelled:true}`；界面追加「已停止这一轮执行。」，同时保留已经收到的部分回答。
- **额度保护。** 如果 Agent 报出额度或鉴权失败，界面会显示一条带「交接」入口的横幅，而不是静默失败。

## 导入本机历史

侧栏「引入其他 Agent 的上下文」下面的「导入本机历史」按钮，读取这个工作区里已经被别的 CLI 写下的对话。按钮右侧显示可导入的份数（窗口起来后自动刷新，之后每 2 分钟一次）。弹窗底部有两个动作：

- **导入为会话**：变成普通的 AgentDeck 会话 —— 之后可以接着在这里说下一句，而不是回终端里复制粘贴。
- **带进当前会话**：不新建会话，只把记录压缩成一份交接摘要挂到当前会话（和「交接」是同一条链路），下一轮请求生效。侧栏不会多出一行：这份记录以 `hidden` 会话存在，仅用于解析标题和摘要；在右侧面板的「交接记录」里移除时，会连同这份隐藏记录一起清掉。

- **三个来源，都是只读。** `~/.claude/projects/<slug>/*.jsonl`、`~/.codex/sessions/**/rollout-*.jsonl`（按 `session_meta.payload.cwd` 过滤，只取属于当前工作区的）、`~/.cursor/projects/<slug>/agent-transcripts/*.txt`。`AGENTD_HISTORY_ROOT` 可以把这个根换掉（测试与第二套隔离实例用）。
- **目录名编码不一样。** Claude Code 把 `/Users/me/repo` 存成 `-Users-me-repo`（前面带一个横线），Cursor 存成 `Users-me-repo`（不带）。所以 `history.ts` 里是 `claudeSegment()` 与 `cursorSegment()` 两个函数，不是共用一个 slug；一开始共用，真实数据一条都找不到。
- **不把噪音当对话。** Claude 的 jsonl 会跳过 `isSidechain`/`isMeta` 记录，并丢掉 slash 命令的包装（`command-name`、`local-command-stdout` 等连内容一起删）；Cursor 的 transcript 有缩进状态机，`[Thinking]` 与 `[Tool call]`/`[Tool result]` 的载荷被丢弃，只有工具调用之后不缩进的那几行才是真回答；`user_query` 这种标签只去标签、保留里面的原话（整块删掉会把用户那一侧全过滤光）。AgentDeck 自己发的 prompt 前面有一段「你正在 AgentDeck 桌面端里执行任务…」，导入时从 `## 当前请求` 之后取。
- **上限。** 最多 40 份、每份 200 轮、每轮 8000 字符，超过 12MB 的文件直接跳过。
- **安全。** 记录 id 是 `agent:绝对路径`；读之前会 `resolve` 并检查是否落在上面三个允许根之内，越界一律返回 null —— 这个协议不能变成任意文件读取。
- **重复导入** 会切到已经导入过的那条会话，不会造出两份；导入不会改动原文件。

验证：Cursor 在这个仓库里跑过一轮，弹窗里列出的就是它（`梳理一下项目`，2 条消息，12 分钟前），导入后侧栏 Cursor 组里出现同名会话、聊天区是真实的架构总结、toast 显示「已导入 1 份记录，共 2 条消息」，重启后仍在。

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

## 任务编排（把一个目标拆成多个任务）

侧栏解决的是「本机有哪些 Agent」；编排解决的是下一个问题：给一个目标，谁来干、拆成几件、干到哪一步。这一层在右侧面板的「任务」标签里：写一个目标、点「拆解并派发」（或按 ⌘↵），下面就是每个任务的执行器、分支、状态和结果。

- **协议**：`{"type":"orchestrate","goal":"…","autoApprove":true}` 发起，先订阅 `{"type":"tasks"}` 收进度；`{"type":"task-cancel","id"}` 取消单个任务，`{"type":"task-merge","id"}` 把已完成任务的分支合并回主干，`{"type":"task-discard","id"}` 收掉失败任务留下的工作树，`{"type":"tasks-clear"}` 清掉已结束的。任务列表存进 `tasks` 表，重启后恢复（上次停在 running 的任务会重新排队）。
- **规划**：挑一个能用的执行器（优先 claude → codex → cursor），用带 `AGENTD_PLAN_V1` 标记的提示词要求只输出 `[{"title","detail"}]`。模型把 JSON 包在说明文字或代码块里也能解析：取最外层数组、逐条校验 `title`/`detail`。规划器失败（没装、没登录、没返回 JSON）时退化成「一个任务 = 整个目标」并注明原因，不会把目标丢掉。
- **派发**：`daemon/src/orchestrator.ts` 只持有队列，不认识进程；提示词、argv、工作树、取消都由 `daemon/src/index.ts` 注入。默认全局同时 2 个任务（`AGENTD_MAX_PARALLEL`）、每个执行器同时 1 个（`AGENTD_AGENT_PARALLEL`）；只在已安装、已接入且 `auth !== "missing"` 的 CLI 执行器之间分配，按当前运行数最少优先，所以活儿会摊开而不是全压第一个。
- **隔离**：每个任务用自己的 git worktree（`agentdeck/run-…` 分支，含序号与随机后缀，两个任务同一秒启动也不会撞分支），两个任务同时改文件不会互相踩。取消或失败时清理那棵干净的工作树；有未提交改动就留着。
- **无人值守必须显式打开自动批准**：`autoApprove` 为假时 `orchestrate` 直接拒绝并说明原因 —— headless 执行器没有回合中途弹权限的通道。
- **真机验证**（`npm run orchestrator:probe`，mock 执行器）：3 个任务分给 2 个执行器、并发 2；逐条 `done`，每棵工作树都真实存在；重启后从 sqlite 恢复；取消运行中的任务 → `cancelled`，子进程被杀、干净工作树被移除。
- **看板**：按目标分组，每行是「状态 + 标题 + 执行器 + 分支」，点开看任务说明、执行器返回的正文和错误。运行中和排队中的行有「取消」，已完成未合并的行有「合并回主干」，已合并的显示徽标，失败或取消留下的工作树有「清理工作树」。底部「清空已结束」把终态任务从列表里去掉。
- **合并回主干**：要求主工作区干净（有未提交改动就拒绝并在提示里说明），然后 `git merge --no-ff` 合进当前分支；冲突时 `git merge --abort` 回滚并报错，不会把仓库留在半个合并里。成功后删掉工作树与 `agentdeck/run-*` 分支，行上的分支引用也清掉。
- **失败保留工作树**：失败或取消不删有改动的树，方便看清这一轮到底改了什么；确认不需要了再点「清理工作树」。
- **会话不会跨任务复用**：编排里每个任务仍然新起进程与新会话，本轮只给交互式 ACP 会话做了 `session/load`（见下文）。
## 审批

ACP Agent 和 Claude Code CLI 都能在一轮执行途中弹出一张卡片，等你回答再继续。Codex 与 Cursor Agent 目前还只有输入框里的全局开关。

### ACP Agent：真正按请求的审批

ACP Agent 会在执行途中发 `session/request_permission`，这是一对请求/响应 —— Agent 会挂起，直到被回答。守护进程把它作为 `permission` 事件转发给窗口并阻塞等待；窗口在输入框上方显示一张审批卡片，按钮就是 Agent 给出的选项（`允许 / allow_once`、`拒绝 / reject_once` …），答案通过**另一条短连接**以 `permission-reply` 发回。流式连接无法自己回答：它正卡在被挂起的那一轮里面。

几个从外部看不出来的细节：

- 待处理的请求存在守护进程全局的 map 里，而不是挂在 socket 上，因为回执来自另一条连接。
- 回执按事件和回执双方都携带的 **session id** 路由，而不只依赖守护进程本地的请求 id，所以两个会话同时挂起时各自拿到自己的答案。id 与 session 对不上的回执会被拒绝。
- 超过 180 秒无人回答视为拒绝；关闭窗口会拒绝它拥有的所有请求，所以挂起的一轮永远不会漏掉子进程。
- 卡片显示期间取消这一轮，会先拒绝请求，再取消这一轮。
- 打开「自动批准」时卡片不会出现：守护进程自己挑第一个 `allow_*` 选项。
- 两个方向都用 mock agent 验证过：允许 → `✓ 已允许：运行 ls -l` … `done(end_turn)`；拒绝 → `⚠️ 已拒绝：运行 ls -l` … `done(refusal)`（`scripts/approval-probe.ts`）。

### Claude Code CLI：把权限提示变成一个 MCP 工具

`claude --help` 里看不到，但 2.1.74 有一个隐藏的 `--permission-prompt-tool <tool>`（只在 `--print` 下生效）：它让 CLI 在需要工具权限时，先调用指定的 MCP 工具，把决定权交给外部。每轮开始前守护进程写一份配置到 `~/Library/Application Support/AgentDeck/mcp/<session>-<ts>.json`（0600），里面是让**本项目自己**以 `--mcp-permission` 启动的 stdio MCP server；CLI 于是先调 `mcp__agentdeck__approval`，参数是 `{tool_name, input}`。

这个 server 把请求 POST 到守护进程的 `/permission`，守护进程复用 ACP 那套 `pendingPermissions`，发一个 `kind: "cli"` 的 `permission` 事件；卡片上的按钮是「允许这一条 / 拒绝」。答案回来后再作为 JSON 文本交回 CLI，它才真正执行或放弃。整条链是：卡片 → 另一条短连接上的 `permission-reply` → HTTP → MCP 工具的返回值 → CLI 继续。

两条只能靠读二进制才能知道的约束，踩过才知道：

- **允许必须带 `updatedInput`。** CLI 的 zod schema 里 `updatedInput` 不是 optional，只回 `{"behavior":"allow"}` 会被判 `Invalid input`，模型会以为被系统拒绝。所以允许时把原始 `input` 原样回传；拒绝时必须带 `message`。
- **必须用 `--permission-mode default`。** 2.1.74 的 `acceptEdits` 会自己放行 Bash（实测 `claude -p 'touch accept-edits.txt && ls' --permission-mode acceptEdits` 直接执行），那样卡片永远不会出现。只有在写不出 MCP 配置时，才退回 `acceptEdits`。

已用真 claude 端到端验证：`[card] Bash：touch e2e-allow.txt && ls` → 允许 → 命令真的执行，模型回贴 `ls` 输出且文件存在于磁盘；拒绝 → 模型回「看起来你在 AgentDeck 中拒绝了这条命令」，文件没有生成。每轮结束会删掉那份 MCP 配置。

### 显式的「自动批准」开关

输入框里还有一个全局开关，语义是「别问了，都放行」：

- **开（自动批准）。** 本次应用运行期间的每一轮都会带上 `--dangerously-skip-permissions`，Bash、git 和测试都能直接执行，卡片不再出现（ACP Agent 的权限请求也由守护进程自己挑第一个 `allow_*` 选项）。已端到端验证：打开开关后，一轮请求 `touch autoapprove-ok.txt && ls -l autoapprove-ok.txt` 返回了真实的 `ls` 输出，文件也确实存在于磁盘上。
- **关（默认）。** Claude Code 走上面的卡片。Codex（`codex exec`）与 Cursor Agent（`cursor-agent -p`）没有这条回传通道，这个开关对它们也不起作用：它们按自己的非交互默认策略跑，要精确控制权限请在终端里执行。

这个开关是刻意不持久化的：每次新启动都会回到关闭，因为它是唯一一个让 Agent 可以执行任意命令的设置，不应该被上一个窗口静默继承。

## ACP Agent（Qoder / OpenCode）

`daemon/src/acp.ts` 是一个很小的 Agent Client Protocol 客户端：基于 stdio 的 JSON-RPC 2.0，一行一个对象。

```
initialize            -> protocolVersion, agentCapabilities, agentInfo
session/new {cwd}     -> sessionId
session/load {sessionId, cwd} -> sessionId (resume the previous turn's session)
session/prompt {sessionId, prompt:[{type:"text",text}]} -> {stopReason}
session/update        <- agent_message_chunk / tool_call (streamed into the chat)
session/request_permission <- answered by the window (a card) or by 自动批准
session/cancel        -> stop the turn
```

因为 `session/request_permission` 是一对真正的请求/响应，审批决定能在执行途中真正传回 ACP Agent：请求会变成窗口里的卡片（见 [审批](#user-content-审批)），而打开「自动批准」时则由守护进程自己回答。Claude Code 通过它的 MCP 审批工具达到同样的效果。

每一轮都会新起一个 Agent 进程（CLI 与 ACP 一致），所以守护进程记住「某个 Deck 会话 + 执行器 + cwd」上一次拿到的 ACP `sessionId`，下一轮握手后先发 `session/load`；成功就接着同一个 ACP 会话，失败（Agent 不支持，或新进程已经不认这个 id）就回落到 `session/new`，并往聊天里写一行「上一轮的 ACP 会话已不存在，这一轮新开了一个。」—— 不会假装还带着上下文。

缓存只在内存里（守护进程重启后从 `session/new` 开始），因为 ACP 会话 id 的生命周期由 Agent 决定。测试见 `tests/acp-session.test.ts`：第二轮回「已恢复上一轮会话。」，换个 Deck 会话不会串；删掉 mock 的状态文件后回落那次也会明确提示。

在没装 Qoder/OpenCode 的情况下完成的验证：

- `scripts/mock-acp-agent.ts` 实现了服务端的最小集合（`session/update` 分片、一个权限请求、`session/cancel`、`session/load`；`MOCK_ACP_STATE` 把会话 id 落到文件，用来模拟「跨进程还记得」的 Agent）。
- `bun scripts/acp-selfcheck.ts` 通过真实客户端驱动它：批准 → `end_turn` + `权限已允许`；拒绝 → `refusal` + `权限被拒绝`。
- `bun scripts/approval-probe.ts` 对着运行中的 sidecar 驱动审批总线：允许、拒绝，以及两个会话同时挂起、按 session id 分别回答（CI 在 macOS 和 Linux 上跑它）。
- sidecar 接受 `AGENTD_BIN_<AGENT>` 作为测试钩子（`AGENTD_BIN_OPENCODE=$PWD/scripts/mock-acp`），所以即使没装 CLI，整个应用也能跑一轮 ACP。
- 轮次级检查：打开「自动批准」时这一轮会流式输出并结束于 `stopReason=end_turn`；关闭时结束于 `refusal`；取消一轮慢任务会返回 `done{cancelled:true}`，并且不留下 Agent 进程。

## 设置：API Key 直连与自定义模型

侧栏左下角的齿轮（折叠时也在）会打开设置。它解决的是「本机没装 CLI，或想用某个 CLI 不路由的模型」这件事：填一个 Base URL + Key，就能直接在同一个窗口里对话。

- **两种协议覆盖所有厂商。** `OpenAI 兼容`（`POST <base>/chat/completions`）覆盖 DeepSeek、Moonshot、智谱 GLM、通义千问、SiliconFlow、OpenRouter、vLLM、Ollama、LM Studio 等；`Anthropic Messages`（`POST <base>/v1/messages`）覆盖 Anthropic 及其兼容网关。内置一键预设只是快捷方式，**任何**符合这两种协议的地址都能填「自定义」。
- **自定义模型。** 可以手动填任意模型 id（包括厂商的私有部署名），也可以点「拉取模型」直接调用 `GET <base>/models`（Anthropic 协议为 `GET <base>/v1/models`）把线上模型列出来勾选。
- **Key 存在哪。** macOS 上存进登录钥匙串（service `AgentDeck`、account `provider:<id>`），`agentdeck.db` 的 `settings` 行里只留 `"apiKey": ""` 和 `"hasKey": true`，所以那份同时装着所有会话记录的数据库即使被拷走也没有凭据。读写都走 `security` 命令行，钥匙串条目因此属于一个固定的程序，读回时不会弹「agentdeck 想要访问钥匙串」这种窗口里没法回答的框。Linux / Windows 上没有对应实现，Key 会退回存进 `settings` 表 —— 设置面板的说明和这里都写明。删掉一个供应商时，它的钥匙串条目也会一起删除。
- **Key 不进渲染进程的请求。** `/agents` 只回报「有没有 Key」；真正发请求的是 agentd。`settings-get` 会把完整配置返回给设置窗口，因为那里需要能编辑。
- **两种模式的能力差别。** API 模式只做对话：没有文件读写、没有命令执行、没有审批卡片。要改代码请切回 CLI 执行器。界面会明确提示这一点。
- **取消与错误。** 停止按钮对 API 回合是 `AbortController.abort()`；HTTP 非 2xx 会把状态码和响应体前 300 字符显示在气泡里，流结束却没有任何文本会明确报错，而不是留一个空回答。

## 一个窗口，一个 agentd

三件事保证同一个数据库永远只有一个写者：

- **单实例。** `tauri-plugin-single-instance` 注册在 builder 最前面（放晚了第二个进程会先起自己的 sidecar，两边 700ms 防抖的快照互相覆盖，表现就是「会话丢了」）。再次双击图标只会把已有窗口提到前面。
- **一个数据库一个守护进程。** agentd 启动时用 `agentdeck.db.lock`（pid 文件）抢占数据库；发现持有者还活着，就等对方 1.5 秒的孤儿看门狗窗口再退出；持有者已死则直接接管。退出时清锁，所以崩溃留下的锁不会挡住下一次启动。实测：对同一个 `AGENTD_DB` 起第二个 sidecar，7 秒后以「another daemon already owns」退出，第一个照常服务。
- **连不上会自己重试。** `daemon_info` 的失败**不缓存**（旧实现缓存了 null，于是一个拿不到 sidecar 的窗口会永远停在「0 个执行器 / agentd 未连接」，只能重启）。探测循环连不上时每 2.5 秒重试，主区会显示「agentd 还没连上」和「重试连接」按钮，历史记录在 sidecar 起来之后自动补载。**sidecar 自己死掉也能拉起来**：探测前会调 Rust 的 `ensure_daemon`，它发现子进程已经退出就重新 spawn 一个（窗口进程没有能力自己 spawn，旧版本遇到这种情况只能退出重开）。实测：`kill` 掉 agentd 后下一次探测就把新的 sidecar 拉起来了，界面自己恢复成 3 个执行器。

## 目录结构

```
agentdeck/
├── src/                 React 界面（组件、玻璃拟态样式、data.ts 里的 Agent 元数据）
├── src/lib/daemon.ts    sidecar 的 WebSocket 客户端
├── src/components/SettingsDialog.tsx  API Key 供应商与自定义模型
├── daemon/src/index.ts  Bun sidecar：/health + WS prompt 流 + CLI 适配器
├── daemon/src/providers.ts  API Key 直连（OpenAI / Anthropic 两种 SSE）
├── src-tauri/           Rust 外壳、vibrancy、sidecar 监管、打包配置
├── scripts/             build-sidecar.sh、make-icon.py
└── vite.config.ts       开发服务器，监听 :1420
```

## 测试

```bash
npm test                 # 全部用例（bun test tests）
bun test tests/daemon-tasks.test.ts   # 单个文件
```

测试跑的是**真实的 daemon 进程**，不是把模块拆开来的假对象：`startDaemon()` 用 `Bun.spawn` 起 `daemon/src/index.ts`，`AGENTD_PORT=0` 拿随机端口、`AGENTD_DB` 指向临时库、`AGENTD_DATA` 指向临时数据目录（工作树也落在那里），然后通过 stdout 的 `{"event":"listening"}` 握手拿端口和 token，再用 WebSocket 客户端说协议。每个测试文件一套独立数据库，进程退出时删干净。当前 69 个用例，约 16 秒跑完。

| 文件 | 覆盖 |
| --- | --- |
| `tests/orchestrator.test.ts` | 计划解析（围栏 JSON、缺字段、标题截断、条数上限）、调度（并行上限、最少负载分配、取消、重启后 running→queued、`clear` 只删已结束） |
| `tests/providers.test.ts` | 供应商配置归一化、OpenAI `"/models"` 与 Anthropic `"/v1/models"` 探测、两条 SSE 流的增量解析、非 2xx 报错 |
| `tests/context.test.ts` | 交接摘要与历史预算（超预算保留最新、按字符截断）、`buildPrompt` 的拼装顺序、配额错误识别 |
| `tests/daemon-basics.test.ts` | 握手、`ping`、无 token 拒连、HTTP `/health` 开放而 `/state` 要 token、快照往返与重启后恢复（含 `activeId`）、`/agents`、git 状态与 patch、审批回执、空转取消 |
| `tests/daemon-prompt.test.ts` | mock CLI 的流式输出（started/meta/chunk/done）、工作树覆盖 cwd、同一连接重复提交、取消后子进程真的被杀、401 映射成「先 login」提示 |
| `tests/daemon-worktree.test.ts` | 一次运行一棵树（在仓库外）、非 git 仓库拒绝、脏树拒绝退出、干净后删除目录与分支、缺 path 报错 |
| `tests/daemon-tasks.test.ts` | 走 WebSocket 的完整编排：未开自动批准被拒、拆解派发、全部完成、脏工作区拒绝合并、合并后分支消失、清理失败任务的工作树、清空已结束 |
| `tests/history.test.ts` | 导入本机历史：三个来源的目录编码、slash 命令与 sidechain 过滤、Cursor 的 thinking/tool 载荷剔除、越界 id 拒绝、WS 往返 `history` / `history-import` |

写这些用例时抓到两个真 bug，都已修：快照保存时把 `activeId` 丢了（重启永远打开第一个会话），以及 `appDataDir()` 没有逃生口（测试会把工作树写进真实用户目录）——后者就是 `AGENTD_DATA` 的由来。

UI 层没有单测：界面在 WebView 里，要跑起来需要 Playwright/tauri-driver 那一套。界面改动目前靠手工点 + 截图核对。

## CI 与发布

`.github/workflows/ci.yml` 在每次 push 到 `main` 和每个 PR 时运行，共五个 job：

1. **web** —— `npm ci`、`npm run build`（`tsc --noEmit` 加 Vite 打包）以及 `npm run typecheck:daemon`（通过 `tsconfig.daemon.json` 用 `@types/bun` 检查 sidecar 的 TypeScript），并上传 `dist`。
2. **sidecar** —— 矩阵覆盖 `ubuntu-latest`、`macos-latest`、`windows-latest`：用 Bun 为本机编译 `daemon/src/index.ts`，启动它，断言 `/health` 有应答、带 bearer token 时 `/agents` 返回探测列表、不带 token 时返回 **401**。然后对 mock agent 跑两项协议检查：`bun scripts/acp-selfcheck.ts`（ACP 客户端的允许/拒绝路径）和 `bun scripts/approval-probe.ts`（审批总线，包括两个会话同时挂起，以及回执按 session 而不是过期 id 路由）。启动与检查刻意放在同一个步骤里：sidecar 在父进程消失后就会退出，所以它活不到下一个步骤。mock 通过 `AGENTD_BIN_OPENCODE=$PWD/scripts/mock-acp` 接入。
3. **tests** —— 用 Bun 跑 `bun test tests`（见上面「测试」），带上超时；这些用例会起真实 daemon 并操作 git 工作树，所以 runner 上需要 git。
4. **commitlint** —— 只检查本次 push/PR 引入的提交信息是否满足中文描述约定。
5. **rust** —— 在 `src-tauri` 上跑 `cargo check --all-targets`，矩阵覆盖 macOS、Windows 和 Ubuntu 22.04（预装了 Qt/WebKitGTK 开发包），并先构建 Tauri 将要打包的 sidecar。

`.github/workflows/release.yml` 在推送 `v*` 标签时运行，构建四个目标 —— macOS arm64、macOS x64（在 arm64 runner 上交叉编译，免得为了最后一个 Intel 镜像排上几个小时）、Windows x64（NSIS + MSI）和 Linux x64（deb + AppImage + rpm）—— 并把各自的安装包附加到 GitHub Release。macOS 包在配好 Apple 凭据后会自动**签名 + 公证 + staple**（见下面「签名与公证」），没配就退回未签名版本；Windows 的 SmartScreen 需要另一张代码签名证书，目前没有。

macOS 首次打开的正确姿势（新版系统的拦截弹窗里**只有「完成」和「移到废纸篓」**，没有「打开」）：

1. 在「系统设置 → 隐私与安全性」里点「仍要打开」，macOS 15+ 还要求在该页面输入密码确认；
2. 若仍被拦，执行 `xattr -dr com.apple.quarantine /Applications/AgentDeck.app`；
3. 实在不行绕开 LaunchServices：`open -a /Applications/AgentDeck.app`。

## 签名与公证

安装包是否签名，取决于仓库有没有配 Apple 凭据；工作流本身不用改。

| 情况 | 结果 |
| --- | --- |
| 没有 secrets | 照旧产出未签名包，用户得点「仍要打开」或 `xattr -dr com.apple.quarantine` |
| Apple secrets 齐全 | 构建时用 Developer ID 签名、`notarytool` 公证、把票据 staple 到 `.app` 和 `.dmg`，Gatekeeper 直接放行 |

需要的 secrets（仓库 Settings → Secrets and variables → Actions）：

| secret | 用途 |
| --- | --- |
| `APPLE_CERTIFICATE` | 导出的 `.p12` 的 base64：`openssl base64 -A -in DeveloperID.p12 -out cert-base64.txt` |
| `APPLE_CERTIFICATE_PASSWORD` | 导出 p12 时设的密码 |
| `APPLE_SIGNING_IDENTITY` | `security find-identity -v -p codesigning` 里的完整名字，例如 `Developer ID Application: Your Name (TEAMID)` |
| `APPLE_ID` | 开发者账号邮箱 |
| `APPLE_PASSWORD` | **App 专用密码**（appleid.apple.com 生成），不是登录密码 |
| `APPLE_TEAM_ID` | 开发者账号 Membership 页面里的 Team ID |
| `KEYCHAIN_PASSWORD` | 任意随机串，只给 CI 里的临时钥匙串用 |

一次性准备（任意一台 Mac）：

1. 加入 Apple Developer Program（个人 99 美元/年）。免费账号能签名但不能公证，Gatekeeper 仍然会拦，等于没解决。
2. 钥匙串访问 → 证书助理 → 「从证书颁发机构请求证书」，存到磁盘；到 developer.apple.com 的 Certificates 里新建 **Developer ID Application**，上传 CSR，下载 `.cer` 并双击导入「登录」钥匙串。
3. 在「我的证书」里展开这张证书，右键私钥 → 导出为 `.p12`，设一个密码。
4. `openssl base64 -A -in DeveloperID.p12 -out cert-base64.txt`，把文件内容填进 `APPLE_CERTIFICATE`。
5. `APPLE_PASSWORD` 用 App 专用密码，`APPLE_TEAM_ID` 在 Membership 详情里；`APPLE_SIGNING_IDENTITY` 直接抄 `security find-identity` 的输出。

若导入后 `security find-identity -v -p codesigning` 显示 **0 valid identities**，多半是 p12 里只有证书没有私钥，或缺了 Apple WWDR 中间证书（developer.apple.com 的 Certificates → Apple Worldwide Developer Relations）。工作流遇到这种情况会直接报错并跳过签名，而不是等到公证失败。

> 一个真踩过的坑：**不要**把 `APPLE_SIGNING_IDENTITY` 这类变量写在 job 级 `env` 里。secret 不存在时它会变成空字符串，而 Tauri 只看「变量有没有定义」，于是未签名的构建会去执行 `codesign --sign ""`，在 `Signing with identity ""` / `no identity found` 处直接失败（v0.2.3 第一次发版就是这样红的）。现在的做法是：只有证书真的导入成功后，才把这几个变量写进 `$GITHUB_ENV` 交给后面的构建步骤。

工作流里具体做了什么（`.github/workflows/release.yml`）：

- `Import the Developer ID certificate`：把 p12 导入临时钥匙串并写 `MACOS_SIGNED=1`；`APPLE_CERTIFICATE` 为空时这一步直接跳过，后面的签名步骤也跟着跳过，所以 fork 照样能出包。
- `Sign the sidecar`：用 hardened runtime + `src-tauri/Entitlements.plist`（`allow-jit`、`allow-unsigned-executable-memory`、`disable-library-validation`，Bun 运行时要求）签 `agentd-<triple>`。sidecar 是嵌套可执行文件，不先签，公证会直接报 *code object is not signed at all*。
- 打包步骤把 `APPLE_ID` / `APPLE_PASSWORD` / `APPLE_TEAM_ID` 传给 Tauri CLI，它会 `notarytool submit --wait` 公证、`xcrun stapler staple` 贴票（`.app` 与 `.dmg` 都做）。
- `Verify the macOS signature`：`codesign --verify --deep --strict`（包括 `Contents/MacOS/agentd`）失败会让 job 变红；`spctl` 与 `stapler validate` 只打印告警，因为它们要访问 Apple CDN，网络抖动不该把构建判红。

本地验收（拿到 DMG 后或自己 `tauri build`）：

```bash
codesign --verify --deep --strict --verbose=2 /Applications/AgentDeck.app
codesign -dv --verbose=2 /Applications/AgentDeck.app        # 应出现 Authority=Developer ID Application
spctl -a -vvv -t exec /Applications/AgentDeck.app            # 期望 accepted，且 source=Notarized Developer ID
xcrun stapler validate /Applications/AgentDeck.app
```

配好 secrets 之后要**发一个新 tag**（工作流只在 `v*` tag 上跑），旧 tag 里的产物不会自动重签。

Windows 的 SmartScreen 是另一套凭据（OV/EV 证书或 Azure Trusted Signing，Tauri 支持 `bundle.windows.certificateThumbprint` 或 `AZURE_*` 环境变量），这次没有接。

### 用 curl 安装

不想点浏览器、或者想一条命令装好（会自动处理上面的 quarantine）：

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

也可以直接从 `.app.tar.gz` 安装（体积更小，但要自己建目录）：

```bash
arch=aarch64   # Intel 用 x64
curl -fsSL -o /tmp/AgentDeck.tar.gz \
  "https://github.com/Luzhaotian/agentdeck/releases/download/v0.2.6/AgentDeck_${arch}.app.tar.gz"
mkdir -p /Applications && tar -xzf /tmp/AgentDeck.tar.gz -C /Applications
xattr -dr com.apple.quarantine /Applications/AgentDeck.app
open -a /Applications/AgentDeck.app
```

Linux 同理：`curl -fsSL -o AgentDeck.AppImage <release>/AgentDeck_0.2.6_amd64.AppImage && chmod +x AgentDeck.AppImage && ./AgentDeck.AppImage`，或 `curl -fsSLO <release>/AgentDeck_0.2.6_amd64.deb && sudo dpkg -i AgentDeck_0.2.6_amd64.deb`。Windows 用 PowerShell：`Invoke-WebRequest -Uri <release>/AgentDeck_0.2.6_x64-setup.exe -OutFile AgentDeck-setup.exe`，然后运行安装包。

> 上面的版本号需要和实际 tag 一致；可以先把 `v0.2.6` 换成最新 tag（`curl -s https://api.github.com/repos/Luzhaotian/agentdeck/releases/latest | grep tag_name`）。未签名版本即使走 curl 也过不了 Gatekeeper，所以第 2 步的 `xattr` 不能省。

另外 **Apple Silicon 必须下载 `aarch64.dmg`**：`x64.dmg` 里是纯 `x86_64` 二进制，依赖 Rosetta 2，没装 Rosetta 时进程会静默退出、不显示窗口。Windows 则点「更多信息 → 仍要运行」。

### Homebrew

已经有一个自建 tap（独立仓库 [Luzhaotian/homebrew-agentdeck](https://github.com/Luzhaotian/homebrew-agentdeck)），装的是正式 release 的 DMG。包还没有公证，首次启动若被 Gatekeeper 拦下：`xattr -dr com.apple.quarantine /Applications/AgentDeck.app`。

```bash
# Homebrew 5 起，第三方 tap 要先显式信任一次
brew trust luzhaotian/agentdeck
brew install --cask luzhaotian/agentdeck/agentdeck
brew upgrade --cask agentdeck   # 跟随后续 tag
```

官方 `homebrew/cask` 还进不去（原因见下文「上架 Homebrew cask」）。不想用 Homebrew 的话，`scripts/install.sh` 一条命令下载最新 DMG、清掉 quarantine 并装进 `/Applications`：

```bash
# 直接跑（最新 tag）
curl -fsSL https://raw.githubusercontent.com/Luzhaotian/agentdeck/main/scripts/install.sh | bash

# 或锁定版本
curl -fsSL https://raw.githubusercontent.com/Luzhaotian/agentdeck/main/scripts/install.sh | AGENTD_VERSION=v0.2.6 bash
```

脚本按 CPU 自动挑 `aarch64.dmg` / `x64.dmg`；`/Applications` 不可写时会用 `sudo`。

- **发布说明放在 `RELEASE_NOTES.md`。** workflow 通过 `actions/github-script` 渲染它（只替换 `{{tag}}` 占位符），再把结果交给 `tauri-action`，这样发布说明就能像普通文件一样编辑。
- **预发布由标签决定**：标签里带连字符（`v0.2.6-rc1`、`v0.3.0-beta.2`）会被标记为 *Pre-release*；纯 `v1.2.3` 则是正式发布。要把一个构建转正，不需要改 workflow。

```bash
git tag v0.2.6 && git push origin v0.2.6     # 触发四个目标的发布任务
```

## 上架 Homebrew cask

**现状：进不了官方 `homebrew/cask`，两个硬门槛都还不满足。** `brew audit --new` 会直接拒绝：

1. **Gatekeeper。** Homebrew 会给 cask 下载物打 quarantine，然后用 Gatekeeper 校验；官方 cask 的可执行产物必须在默认配置的 macOS 上通过校验。现在的包未签名、未公证，用户必须手动「仍要打开」或 `xattr`，这与 cask 的信任模型冲突（见 Homebrew 的《Homebrew Security and Supply Chain》→ *Casks have a different trust model*）。所以第一步是 **Apple Developer ID 签名 + 公证 + staple**。
2. **知名度。** 新包需要「独立于作者的公众关注」：GitHub 仓库通常要 **30 forks / 30 watchers / 75 stars**（仓库所有者自荐时是 **90 / 90 / 225**）。仓库满 30 天后才计入。目前是 0，所以即使签名好了，也先放进**自己的 tap**。

### 已完成／需要做的事

| 事项 | 状态 |
| --- | --- |
| 稳定的版本化下载 URL（`/releases/download/<tag>/<file>`） | ✅ 已有 |
| 版本号可从 URL 推导（`version` + `sha256`） | ✅ 已有，`brew create --cask <url>` 能自动填 |
| `livecheck` 能发现新版本 | ✅ GitHub Release URL 默认可查 |
| 多架构（arm64 + Intel） | ✅ 两个 DMG，cask 里用 `arch arm: "aarch64", intel: "x64"` |
| Developer ID 签名 + 公证 + staple | ❌ 需要 Apple Developer Program（$99/年） |
| 知名度门槛（star/fork/watcher） | ❌ 需要时间与传播 |
| 先从自建 tap 分发 | ✅ [homebrew-agentdeck](https://github.com/Luzhaotian/homebrew-agentdeck)，配 `TAP_TOKEN` 后发版自动同步 |

### 自建 tap（现在就能用）

tap 单独放在 [Luzhaotian/homebrew-agentdeck](https://github.com/Luzhaotian/homebrew-agentdeck)，仓库名必须以 `homebrew-` 开头，Homebrew 才认：

```bash
brew trust luzhaotian/agentdeck
brew install --cask luzhaotian/agentdeck/agentdeck
```

`brew trust` 是 Homebrew 5 引入的门槛：第三方 tap 里的 cask 在被显式信任前不会加载，非交互安装会直接报 `Refusing to load cask … from untrusted tap`。未签名包在**自建 tap** 里可以分发（保留校验和并用 `caveats` 提示），只有官方 tap 会卡 Gatekeeper。cask 现在的样子（`Casks/agentdeck.rb`）：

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

要点：

- `arch arm: "aarch64", intel: "x64"` 让同一个 cask 拼出两个 DMG 的文件名；**不要**用 `version :latest` + `sha256 :no_check`，官方 tap 对未签名包不做例外，自建 tap 也应保留校验。
- `sha256` 两个值由 [scripts/update-cask.mjs](scripts/update-cask.mjs) 从 GitHub Releases API 里直接读 `digest`（`sha256:…`），不需要下载 40+ MB 的 DMG。
- `app "AgentDeck.app"` 是唯一需要的 artifact stanza；`zap trash` 覆盖数据库、钥匙串之外的缓存、偏好、WebKit 数据。
- 还没公证，所以 cask 里带一段 `caveats`，`brew install` 结束时会直接打印 `xattr -dr com.apple.quarantine` 的处理办法；README 里也写了一遍。等签名公证完成后删掉这段。
- **发版自动同步 cask**：`release.yml` 末尾有一个 `cask` job，只有配了 `TAP_TOKEN`（能推 tap 仓库的 fine-grained token）才会跑 —— clone tap、跑 `scripts/update-cask.mjs "${GITHUB_REF_NAME}"`、有 diff 才 commit+push。没配 token 时整个 job 打印一行然后退出，fork 不会红。手动补跑：`node scripts/update-cask.mjs v0.2.6 --cask ../homebrew-agentdeck/Casks/agentdeck.rb`。
- 官方提交前自测：`brew install --cask ./Casks/agentdeck.rb && brew uninstall --cask agentdeck && brew audit --new --cask agentdeck && brew style --fix --cask agentdeck`。

### 上官方 `homebrew/cask` 的完整清单

1. 加入 Apple Developer Program，创建 **Developer ID Application** 证书。
2. 按前面「签名与公证」配好 secrets，发一个带签名的新 tag（工作流会自动签名、公证、staple）。
3. 验证：`spctl -a -vvv -t install AgentDeck.app` 返回 `accepted`，`codesign -dv --verbose=4` 显示 Developer ID。
4. 仓库达到知名度门槛（或准备在 PR 里说明理由），把 DMG 的 `sha256`、`brew audit` 结果一起提交 PR。
5. PR 合并后 `brew install --cask agentdeck` 即生效；后续 tag 需要同步 bump cask（可配 autobump，因 URL 版本化，Homebrew 会自动跟进）。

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

签名与公证通过 `APPLE_SIGNING_IDENTITY`、`APPLE_ID`、`APPLE_PASSWORD` 和 `APPLE_TEAM_ID` 配置（CI 里另有 `APPLE_CERTIFICATE`、`APPLE_CERTIFICATE_PASSWORD`、`KEYCHAIN_PASSWORD`，完整步骤见「签名与公证」）；`src-tauri/Entitlements.plist` 已经带了 Bun sidecar 需要的 JIT 权限。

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
| Claude Code | `claude -p <text> --output-format stream-json --verbose --include-partial-messages --permission-mode default --mcp-config <每轮配置> --permission-prompt-tool mcp__agentdeck__approval`（打开自动批准时换成 `--dangerously-skip-permissions`） | 端到端可用；流式输出增量，通过 `meta` 回报真实模型，权限请求会变成卡片 |
| Cursor Agent | `cursor-agent -p <text> --output-format stream-json --stream-partial-output --workspace <cwd>` | 适配器已实现；这个账号目前报「No models available」 |
| Codex | `codex exec --json --skip-git-repo-check <text>` | 适配器解析 `item.completed` / `agent_message`；本机装了但这个 CLI 未登录，所以界面标记为未登录，一轮请求会返回 401 提示 |
| Qoder | `qoderclicn --acp`（基于 stdio 的 ACP） | 真实 ACP 客户端：握手、流式 `session/update` 分片，权限请求由「自动批准」开关回答 |
| OpenCode | `opencode acp`（基于 stdio 的 ACP） | 同一个 ACP 客户端。本机两个 CLI 都没装，所以只用 `scripts/mock-acp-agent.ts` 里的 mock agent 验证过 |
| API Key 直连 | `POST <base>/chat/completions` 或 `POST <base>/v1/messages`（SSE 流式） | 在设置面板里配置；`daemon/src/providers.ts` 解析两种 SSE，用 mock OpenAI / Anthropic 服务端到端验证过流式与取消 |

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
10. ~~基于 `session/request_permission` 的审批总线：窗口里的卡片，在第二条 socket 上回答，超时或关窗即拒绝。~~
11. ~~Claude Code 的逐条审批：用隐藏的 `--permission-prompt-tool` 把权限提示变成一个 MCP 工具，答案从窗口回到 CLI。~~（Codex 与 Cursor Agent 仍没有回传通道。）
12. ~~Qoder/OpenCode 的 ACP 适配器（`initialize` → `session/new` → `session/prompt`，`session/update` 事件）。~~
13. ~~设置面板：API Key 直连国内外任意 OpenAI / Anthropic 兼容模型，含自定义 Base URL 与自定义模型 id。~~
14. ~~任务编排：目标 → 规划器拆任务 → 队列按可用性分配到各执行器，每任务独立 worktree，可取消、可持久化。~~（daemon 与看板都已接上。）
15. ~~导入本机历史：只读解析 Claude Code / Codex / Cursor 的 transcript，导入成可以继续对话的普通会话。~~
16. Homebrew。自建 tap 已通（`homebrew-agentdeck` + `brew install --cask luzhaotian/agentdeck/agentdeck`，发版时 `release.yml` 的 `cask` job 同步版本号与 sha256）；进官方 `homebrew/cask` 还差签名 + 公证（工作流已就绪，见「签名与公证」）与知名度门槛。