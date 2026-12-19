## AgentDeck {{tag}}

一个把本机已有的 CLI agent（Claude Code / Codex / Cursor Agent / Qoder / OpenCode）收进同一个窗口的桌面端：会话、交接、变更、隔离工作树、审批，都在一层里。

### 0.2.7：回到单窗口会话主线

这一版没有新界面，只把范围收回到最初的目标 —— 给已经付费的 CLI 订阅一个共享的会话层。

- **删掉任务编排**：右侧「任务」标签、自动拆解与派发（`orchestrator.ts`、`turns.ts`）、任务协议和对应测试都移除了。
- **删掉 API Key 直连与设置面板**：`providers.ts`、`secrets.ts`、`SettingsDialog.tsx` 和相关协议一并移除；会话只走本机已装的 CLI。
- **保留**：执行器探测与会话、流式与取消、交接（含「带进当前会话」）、审批卡片与自动批准、真实 git 变更、隔离工作树、导入本机历史、ACP `session/load`、单实例与断连重连。
- 测试从 71 个精简到 43 个（被砍功能的用例一并删掉）；两份 README 重写成一页纸。
- 数据库格式没有变，升级后原有会话、消息与交接关系照旧。

### 0.2.6：把本机历史接进交接，ACP 复用会话

- **导入本机历史多了一个动作「带进当前会话」**：不新建会话，把选中的 transcript 压成一份交接摘要挂到当前会话，下一轮请求生效。侧栏不会多出一行（这份记录以 `hidden` 会话存在，只用来解析标题和摘要），在右侧「交接记录」里移除时连隐藏记录一起清掉。原来的「导入为会话」不变。
- **ACP 会话能跨轮复用了**：每轮仍然新起进程，但守护进程记住某个「Deck 会话 + 执行器 + cwd」上一次的 ACP `sessionId`，下一轮握手后先发 `session/load`；Agent 不支持或新进程不认这个 id 时回落到 `session/new`，并在聊天里明说「上一轮的 ACP 会话已不存在，这一轮新开了一个。」，不假装上下文还在。
- **测试**：新增 `tests/acp-session.test.ts`（恢复成功、不同 Deck 会话不串、Agent 忘记会话时回落并提示），mock ACP Agent 支持 `session/load`，可用 `MOCK_ACP_STATE` 把会话 id 落到文件来模拟跨进程记忆。全部 71 个用例通过。

### 0.2.5：导入本机历史

- **侧栏新增「导入本机历史」**：读取这个工作区里 Claude Code / Codex / Cursor 已经写下的对话，多选导入成普通会话 —— 之后可以接着在 AgentDeck 里说下一句，而不是回终端复制粘贴。按钮右侧显示可导入的份数（窗口起来后自动刷新，之后每两分钟一次）。
- **三处来源，全程只读**：`~/.claude/projects/<slug>/*.jsonl`、`~/.codex/sessions/**/rollout-*.jsonl`（按 `session_meta.payload.cwd` 过滤到当前工作区）、`~/.cursor/projects/<slug>/agent-transcripts/*.txt`。导入不会改动原文件。
- **只留对话，不留噪音**：跳过 sidechain / meta 记录与 slash 命令包装，丢掉 Cursor 的 `[Thinking]` 和工具调用载荷，`user_query` 只去标签；AgentDeck 自己那段 preamble 从「## 当前请求」之后取。
- **重复导入只是切过去**：已经导过的记录在弹窗里标着「已导入」，再点不会造出第二份。协议里的记录 id 是 `agent:绝对路径`，读之前校验必须落在允许根内，不会变成任意文件读取。
- 顺手修掉：侧栏的可导入份数以前只在打开弹窗时才刷新，现在窗口一上来就是真实数字。

### 0.2.4：Claude Code 的逐条审批

- **CLI 也能在执行途中回答权限了**：Claude Code 要跑命令时不再直接执行、也不再被静默拒绝，而是在输入框上方弹出审批卡片。「允许这一条」命令才真正执行，「拒绝」会让模型知道这一步被否了，它会换个做法或停下来问你。
- **实现方式**：每轮开始前写一份 MCP 配置，用 `claude` 隐藏的 `--permission-prompt-tool` 把权限提示变成一个 MCP 工具；请求经 sidecar 的 `/permission` 变成卡片，答案从另一条短连接回到 CLI。配置文件在轮次结束后删除。
- **两个只有读二进制才能发现的约束**：允许必须回传 `updatedInput`（否则 CLI 的 schema 判 `Invalid input`，模型会以为被系统拒绝）；必须用 `--permission-mode default`，因为 2.1.74 的 `acceptEdits` 会自己放行 Bash，卡片根本不会出现。
- **「自动批准」开关保持不变**：打开后整轮都不再询问（`--dangerously-skip-permissions`），适合无人值守的任务编排；Codex 与 Cursor Agent 仍按各自 CLI 的非交互默认策略执行。
- 已验证：允许时命令真的执行并回贴 `ls` 输出、文件确实生成；拒绝时模型回复被拒且文件未生成。

### 0.2.3：任务看板

- **右侧面板新增「任务」标签**：写一个目标、点「拆解并派发」，调度器挑一个执行器把目标拆成几条任务，各自跑在独立的 `agentdeck/run-*` 工作树里。每行显示状态、执行器、分支，点开能看任务说明、执行器返回的正文和错误。
- **合并回主干**：已完成的任务点「合并回主干」就走 `git merge --no-ff`；主工作区有未提交改动时拒绝并在提示里说明，冲突时自动 `git merge --abort` 回滚，不会把仓库留在半个合并里。成功后工作树与临时分支一并删除。
- **失败的任务保留改动**：失败或取消只清理干净的工作树，有改动就留着方便看清楚；不需要了再点「清理工作树」。
- **无人值守必须显式打开自动批准**：编排会直接执行命令，所以「自动批准」没开时派发按钮是禁用的，并说明原因。

### 0.2.2 的修正

- **设置面板（0.2.1 的代码，这次才真正装进安装包）**：侧栏左下角齿轮打开设置，可添加任意 **API Key 供应商** —— 支持 OpenAI 兼容（DeepSeek / Moonshot / 智谱 GLM / 通义千问 / SiliconFlow / OpenRouter / Ollama / vLLM …）与 Anthropic Messages 两种协议，内置一键预设，也能填**自定义 Base URL 与自定义模型 id**；点「拉取模型」可在线列出该账号可用的模型。API 回合为纯对话，不走本机文件、也不出审批卡片。
- **API Key 改存系统钥匙串（macOS）**：`agentdeck.db` 的 `settings` 行只剩 `"apiKey": ""` 与 `"hasKey": true`，凭据放进登录钥匙串（service `AgentDeck`）。删掉供应商时条目一并清除；Linux / Windows 仍存在 `settings` 表，README 已注明。
- **单实例**：第二次启动只会把已有窗口提到前面。此前两个实例会各起一个 sidecar、共用同一个数据库，700ms 防抖的快照互相覆盖，表现为会话丢失。
- **一个数据库一个守护进程**：agentd 用 `agentdeck.db.lock`（pid 文件）抢占数据库，发现持有者还活着就退出，持有者已死则接管；退出时清锁，崩溃留下的锁不会挡住下次启动。
- **断连不再永久卡死**：`daemon_info` 失败不再被缓存，连不上时每 2.5 秒重试，主区给出「agentd 还没连上」和「重试连接」按钮，sidecar 起来后历史自动补载。sidecar 自己崩溃/被杀也能被拉起来（探测前会调 Rust 的 `ensure_daemon` 重新 spawn）。旧版本在这种情况下会永远停在「0 个执行器」，只能退出重开。
- **修复**：侧栏设置按钮此前点击无反应，现在会打开设置面板（折叠模式下也有入口）。
- 工程侧：删掉与自己无关的 `pnpm-lock.yaml`（CI 用的是 `npm ci`），版本号在四处保持一致（0.2.2）。
- **会话管理**：会话带真实时间戳，侧栏按 今天 / 昨天 / 更早 分组；首条消息自动成为会话标题。
- **审批更可靠**：审批回执按会话 id 路由，两个会话可以同时挂起审批而互不串台；轮次结束或失败时自动清理过期卡片。
- **交接摘要修正在源会话读取**，当前请求不再重复发送两遍。
- **变更面板跟随会话的隔离工作树**，切换会话时不再显示上一个目录的 diff。
- 删除了没有实现的占位控件；`⌘K` 现在真的会聚焦搜索框；`⌘B` / `⌘N` / `⇧⌘H` 保持不变。
- 工程侧：daemon 与脚本纳入类型检查（`npm run typecheck:daemon`），CI 增加 ACP 自检与审批总线探针，版本号在四处（package.json / tauri.conf.json / Cargo.toml / daemon）保持一致。

### 下载

| 平台 | 文件 |
| --- | --- |
| macOS (Apple Silicon) | `AgentDeck_{{version}}_aarch64.dmg` |
| macOS (Intel) | `AgentDeck_{{version}}_x64.dmg` |
| Windows (x64) | `AgentDeck_{{version}}_x64-setup.exe`（安装包）或 `.msi`（企业部署） |
| Linux (x64) | `AgentDeck_{{version}}_amd64.deb`、`AppImage`，以及 `rpm` |

#### 用 curl 安装（macOS）

不想点浏览器，或想一条命令装好（会自动清掉 quarantine）：

```bash
# Apple Silicon；Intel 把 aarch64 换成 x64
curl -fsSL -o /tmp/AgentDeck.dmg \
  "https://github.com/Luzhaotian/agentdeck/releases/download/{{tag}}/AgentDeck_{{version}}_aarch64.dmg"

hdiutil attach -nobrowse -readonly /tmp/AgentDeck.dmg
cp -R "/Volumes/AgentDeck/AgentDeck.app" /Applications/
hdiutil detach "/Volumes/AgentDeck"
xattr -dr com.apple.quarantine /Applications/AgentDeck.app
open -a /Applications/AgentDeck.app
```

或直接用 `scripts/install.sh`（自动选架构、下载最新 tag、清 quarantine）：

```bash
curl -fsSL https://raw.githubusercontent.com/Luzhaotian/agentdeck/main/scripts/install.sh | bash
```

Linux：`curl -fsSL -o AgentDeck.AppImage "https://github.com/Luzhaotian/agentdeck/releases/download/{{tag}}/AgentDeck_{{version}}_amd64.AppImage" && chmod +x AgentDeck.AppImage && ./AgentDeck.AppImage`，或 `curl -fsSLO ".../AgentDeck_{{version}}_amd64.deb" && sudo dpkg -i AgentDeck_{{version}}_amd64.deb`。
Windows（PowerShell）：`Invoke-WebRequest -Uri "https://github.com/Luzhaotian/agentdeck/releases/download/{{tag}}/AgentDeck_{{version}}_x64-setup.exe" -OutFile AgentDeck-setup.exe`，然后运行安装包。

> curl 不会绕过 Gatekeeper：未签名版本仍需下面的手动放行步骤。

#### Homebrew

尚未进入官方 `homebrew/cask`：需要 Developer ID 签名 + 公证，以及知名度门槛（详见 README 的「上架 Homebrew cask」）。在那之前请用上面的 `scripts/install.sh`。自建 tap 会在仓库里补上 `Casks/agentdeck.rb` 之后可用。

### 未签名：macOS 首次打开

所有产物都**未签名、未公证**，所以 macOS 会弹「Apple 无法验证」，而且新版 macOS 的弹窗里**只有「完成」和「移到废纸篓」，没有「打开」**。这不是安装失败，需要手动放行：

1. **先在「系统设置 → 隐私与安全性」里点「仍要打开」**。macOS 15+ 还要求到这个页面输入密码确认——在弹窗上再点一次没用，必须走这个入口。
2. 如果第 1 步之后仍被拦（会看到一个更简短的确认框），再执行：

   ```bash
   xattr -dr com.apple.quarantine /Applications/AgentDeck.app
   ```

3. 仍然不行时，直接绕过 LaunchServices 启动一次：

   ```bash
   open -a /Applications/AgentDeck.app
   ```

> ⚠️ **下载对应的架构**：Apple Silicon 机器要装 `aarch64.dmg`。`x64.dmg` 里的二进制是纯 `x86_64`，在 Apple Silicon 上要靠 Rosetta 2 运行，系统设置里没装 Rosetta 时会**静默退出**（进程在、但不出窗口，也没有任何报错）。

- **Windows**：SmartScreen 会警告，点「更多信息 → 仍要运行」。正式分发需要代码签名证书。
- **Linux**：`appimage` 需要先 `chmod +x`。

要让用户双击就能打开，需要 Apple Developer ID（$99/年）+ 公证，或者用 Homebrew cask 分发（cask 可以声明 quarantine 处理方式）。

### 已知限制

- **CLI 后端**（`claude -p` / `codex`）仍只有一个全局的「自动批准」开关，拿不到回合中途的审批：这需要 Agent SDK 的 `canUseTool` 或 Codex 的同类钩子。
- **ACP 会话不记忆**：每个回合新起进程 + 新的 `session/new`，还没有用 `session/load` 复用 agent 自己的会话记忆。
- **Qoder / OpenCode** 的适配器是用 `scripts/mock-acp-agent.ts` 验证的，本机未安装这两个 CLI。
- 安装包本身不含任何 CLI：AgentDeck 只负责驱动你已经装好并登录过的那些命令行工具。