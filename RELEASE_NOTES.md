## AgentDeck {{tag}}

一个把本机已有的 CLI agent（Claude Code / Codex / Cursor Agent / Qoder / OpenCode）收进同一个窗口的桌面端：会话、交接、变更、隔离工作树、审批，都在一层里。

### 本期变更

- **会话管理**：会话带真实时间戳，侧栏按 今天 / 昨天 / 更早 分组；首条消息自动成为会话标题。
- **审批更可靠**：审批回执按会话 id 路由，两个会话可以同时挂起审批而互不串台；轮次结束或失败时自动清理过期卡片。
- **交接摘要修正在源会话读取**，当前请求不再重复发送两遍。
- **变更面板跟随会话的隔离工作树**，切换会话时不再显示上一个目录的 diff。
- 删除了没有实现的占位控件；`⌘K` 现在真的会聚焦搜索框；`⌘B` / `⌘N` / `⇧⌘H` 保持不变。
- 工程侧：daemon 与脚本纳入类型检查（`npm run typecheck:daemon`），CI 增加 ACP 自检与审批总线探针，版本号在四处（package.json / tauri.conf.json / Cargo.toml / daemon）保持一致。

### 下载

| 平台 | 文件 |
| --- | --- |
| macOS (Apple Silicon) | `AgentDeck_*_aarch64.dmg` |
| macOS (Intel) | `AgentDeck_*_x64.dmg` |
| Windows (x64) | `AgentDeck_*_x64-setup.exe`（安装包）或 `.msi`（企业部署） |
| Linux (x64) | `AgentDeck_*_amd64.deb`、`AppImage`，以及 `rpm` |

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