export type PlanItem = { text: string; state: "done" | "active" | "todo" };
export type ToolStatus = "done" | "running" | "error";

export type Block =
  | { kind: "text"; text: string }
  | { kind: "plan"; items: PlanItem[] }
  | {
      kind: "tool";
      name: string;
      target: string;
      meta?: string;
      status: ToolStatus;
      detail?: string;
    }
  | {
      kind: "diff";
      file: string;
      additions: number;
      deletions: number;
      lines: { type: "add" | "del" | "ctx"; text: string }[];
    };

export type Message = {
  id: string;
  role: "user" | "assistant";
  time: string;
  blocks: Block[];
};

export type Session = {
  id: string;
  title: string;
  preview: string;
  agent: string;
  model: string;
  time: string;
  group: "今天" | "昨天" | "更早";
  state: "running" | "idle";
  /** Sessions whose transcripts were imported into this one. */
  handoffs?: string[];
  /** Session this one was forked from when switching executors. */
  inheritedFrom?: string;
};

export type Agent = {
  id: string;
  name: string;
  short: string;
  color: string;
  /** cli = 本机命令行执行器；api = 通过 API Key 直连 */
  kind: "cli" | "api";
  tagline: string;
  models: string[];
  /** 展示名 -> CLI 的 --model 取值；缺省表示不传，跟随 CLI 自己的默认路由 */
  cliModels?: Record<string, string>;
  /** 该组「新建会话」默认选中的模型 */
  defaultModel: string;
};

export const agents: Agent[] = [
  {
    id: "claude",
    name: "Claude Code",
    short: "CC",
    color: "#d9a066",
    kind: "cli",
    tagline: "本机 claude CLI",
    models: ["Claude Sonnet 4.5", "Claude Opus 4.5", "Claude Haiku 4.5"],
    cliModels: {
      "Claude Sonnet 4.5": "sonnet",
      "Claude Opus 4.5": "opus",
      "Claude Haiku 4.5": "haiku",
    },
    defaultModel: "Claude Sonnet 4.5",
  },
  {
    id: "codex",
    name: "Codex",
    short: "CX",
    color: "#8fa8ff",
    kind: "cli",
    tagline: "本机 codex CLI",
    models: ["GPT-5.3-Codex", "GPT-5.3"],
    defaultModel: "GPT-5.3-Codex",
  },
  {
    id: "cursor",
    name: "Cursor Agent",
    short: "CU",
    color: "#9be2c0",
    kind: "cli",
    tagline: "本机 cursor-agent",
    models: ["Composer 2", "Claude Sonnet 4.5"],
    cliModels: { "Composer 2": "composer-2", "Claude Sonnet 4.5": "sonnet-4.5" },
    defaultModel: "Composer 2",
  },
  {
    id: "qoder",
    name: "Qoder",
    short: "QD",
    color: "#c4a7ff",
    kind: "cli",
    tagline: "qoderclicn / ACP",
    models: ["Qwen3.5-Coder-Plus", "Claude Sonnet 4.5"],
    defaultModel: "Qwen3.5-Coder-Plus",
  },
  {
    id: "opencode",
    name: "OpenCode",
    short: "OC",
    color: "#f2b8b5",
    kind: "cli",
    tagline: "opencode acp",
    models: ["DeepSeek V4", "Gemini 3 Pro", "Kimi K2.5"],
    defaultModel: "DeepSeek V4",
  },
  {
    id: "api",
    name: "API Key 直连",
    short: "KEY",
    color: "#7fd4c1",
    kind: "api",
    tagline: "自定义 Base URL + Key",
    models: ["deepseek-chat", "gpt-5.1", "claude-sonnet-4-5"],
    defaultModel: "deepseek-chat",
  },
];

export const seedSessions: Session[] = [
  {
    id: "s1",
    title: "登录重定向重构",
    preview: "三处 redirect 逻辑已收敛到 useAuthRedirect",
    agent: "claude",
    model: "Claude Sonnet 4.5",
    time: "刚刚",
    group: "今天",
    state: "running",
  },
  {
    id: "s2",
    title: "WebSocket 重连策略",
    preview: "指数退避 + 随机抖动，断网 30s 恢复",
    agent: "codex",
    model: "GPT-5.3-Codex",
    time: "12 分钟前",
    group: "今天",
    state: "idle",
  },
  {
    id: "s3",
    title: "迁移 Tailwind v4",
    preview: "移除 tailwind.config.js，改用 @theme",
    agent: "cursor",
    model: "Composer 2",
    time: "1 小时前",
    group: "今天",
    state: "idle",
  },
  {
    id: "s4",
    title: "AgentDeck 桌面壳",
    preview: "Tauri 窗口 vibrancy 与侧边栏骨架",
    agent: "qoder",
    model: "Qwen3.5-Coder-Plus",
    time: "昨天",
    group: "昨天",
    state: "idle",
  },
  {
    id: "s5",
    title: "E2E 稳定性排查",
    preview: "修复 3 个 flaky 的 OAuth 用例",
    agent: "opencode",
    model: "DeepSeek V4",
    time: "昨天",
    group: "昨天",
    state: "idle",
  },
  {
    id: "s6",
    title: "设计系统梳理",
    preview: "统一圆角、阴影与玻璃层级",
    agent: "claude",
    model: "Claude Opus 4.5",
    time: "11 月 28 日",
    group: "更早",
    state: "idle",
  },
];

export const seedMessages: Record<string, Message[]> = {
  s1: [
    {
      id: "m1",
      role: "user",
      time: "10:24",
      blocks: [
        {
          kind: "text",
          text: "登录页现在有三处重复的 redirect 逻辑，帮我抽成一个 hook，并补上测试。",
        },
      ],
    },
    {
      id: "m2",
      role: "assistant",
      time: "10:24",
      blocks: [
        {
          kind: "text",
          text: "我先扫一遍现有实现，确认三处的边界条件是否一致，再决定 hook 的签名。",
        },
        {
          kind: "plan",
          items: [
            { text: "扫描 login / signup / oauth 回调的 redirect 逻辑", state: "done" },
            { text: "设计 useAuthRedirect 的入参与兜底规则", state: "done" },
            { text: "迁移三处调用并删除重复代码", state: "active" },
            { text: "补 Vitest 单测覆盖 open redirect 场景", state: "todo" },
          ],
        },
        {
          kind: "tool",
          name: "Grep",
          target: '"redirect" in src/',
          meta: "7 matches · 18ms",
          status: "done",
          detail:
            "src/pages/login.tsx:42\nsrc/pages/signup.tsx:28\nsrc/pages/oauth/callback.tsx:31\nsrc/lib/routes.ts:12\n...",
        },
        {
          kind: "tool",
          name: "Read",
          target: "src/pages/login.tsx",
          meta: "142 lines · 12ms",
          status: "done",
          detail:
            "const next = searchParams.get(\"next\");\n...\nrouter.replace(next?.startsWith(\"/\") ? next : \"/dashboard\");",
        },
      ],
    },
    {
      id: "m3",
      role: "assistant",
      time: "10:26",
      blocks: [
        {
          kind: "text",
          text: "三处逻辑的差异只在兜底路径：login 用 /dashboard，signup 用 /onboarding，OAuth 回调则读 state.returnTo。我把兜底值做成参数，默认 /dashboard。",
        },
        {
          kind: "tool",
          name: "Edit",
          target: "src/hooks/useAuthRedirect.ts",
          meta: "+64 −0",
          status: "done",
        },
        {
          kind: "diff",
          file: "src/hooks/useAuthRedirect.ts",
          additions: 64,
          deletions: 0,
          lines: [
            { type: "add", text: 'import { useCallback } from "react";' },
            { type: "add", text: 'import { useRouter, useSearchParams } from "next/navigation";' },
            { type: "ctx", text: "" },
            { type: "add", text: "export function useAuthRedirect() {" },
            { type: "add", text: "  const router = useRouter();" },
            { type: "add", text: '  const next = useSearchParams().get("next");' },
            { type: "add", text: "" },
            { type: "add", text: '  return useCallback((fallback = "/dashboard") => {' },
            { type: "add", text: '    const safe = next?.startsWith("/") && !next.startsWith("//")' },
            { type: "add", text: "      ? next" },
            { type: "add", text: "      : fallback;" },
            { type: "add", text: "    router.replace(safe);" },
            { type: "add", text: "  }, [next, router]);" },
            { type: "add", text: "}" },
          ],
        },
      ],
    },
    {
      id: "m4",
      role: "assistant",
      time: "10:27",
      blocks: [
        {
          kind: "text",
          text: "三处调用已迁移，重复代码净减 41 行。单测我补了 6 个用例，重点覆盖 //evil.com 这种协议相对 URL。",
        },
      ],
    },
    {
      id: "m5",
      role: "user",
      time: "10:31",
      blocks: [
        {
          kind: "text",
          text: "顺便把 e2e 也跑一下，重点看 OAuth 回跳。",
        },
      ],
    },
    {
      id: "m6",
      role: "assistant",
      time: "10:31",
      blocks: [
        {
          kind: "text",
          text: "好，我先跑现有的 Playwright 用例，再补一个 OAuth 回跳场景。",
        },
        {
          kind: "tool",
          name: "Bash",
          target: 'pnpm test:e2e --grep "oauth"',
          meta: "running · 8s",
          status: "running",
          detail:
            "Running 4 tests using 1 worker\n  ✓ oauth callback keeps ?next\n  ✓ login redirects to dashboard\n  …",
        },
      ],
    },
  ],
  s2: [
    {
      id: "s2m1",
      role: "user",
      time: "12 分钟前",
      blocks: [
        {
          kind: "text",
          text: "侧栏的 WebSocket 断线后会重连风暴，帮我加指数退避和随机抖动，把恢复时间压在 30 秒内。",
        },
      ],
    },
    {
      id: "s2m2",
      role: "assistant",
      time: "12 分钟前",
      blocks: [
        {
          kind: "text",
          text: "已改成指数退避 + 全抖动：base 400ms，上限 30s，重连成功后重置计数；同时把 ping 超时从 15s 降到 8s，避免半开连接占位。",
        },
        {
          kind: "diff",
          file: "src/lib/socket.ts",
          additions: 23,
          deletions: 9,
          lines: [
            { type: "del", text: "const delay = 1000;" },
            { type: "add", text: "const delay = Math.min(30000, 400 * 2 ** attempt);" },
            { type: "add", text: "const jittered = delay * (0.5 + Math.random());" },
            { type: "ctx", text: "setTimeout(connect, jittered);" },
          ],
        },
      ],
    },
  ],
  s4: [
    {
      id: "s4m1",
      role: "user",
      time: "昨天",
      blocks: [
        {
          kind: "text",
          text: "把 Tauri 窗口做成真正的毛玻璃，侧边栏和标题栏都要透出桌面。",
        },
      ],
    },
    {
      id: "s4m2",
      role: "assistant",
      time: "昨天",
      blocks: [
        {
          kind: "text",
          text: "已经用 window-vibrancy 给主窗口加 NSVisualEffectView，underWindowBackground + 16px 圆角；页面内只对 chrome 层做 backdrop-blur，避免整页发灰。",
        },
      ],
    },
  ],
};
