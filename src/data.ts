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
  /**
   * Imported only so another session can hand off from it: resolve it by id for
   * the summary, but keep it out of the sidebar, which lists real conversations.
   */
  hidden?: true;
  /** Session this one was forked from when switching executors. */
  inheritedFrom?: string;
  /** Isolated git worktree this session's turns run in, if the user opted in. */
  worktree?: { path: string; branch: string };
  /** ISO timestamp the session was created / last worked on. */
  createdAt?: string;
  updatedAt?: string;
};

/** 今天 / 昨天 / 更早 for a session's last activity, computed at render time. */
export function sessionGroup(session: Session): Session["group"] {
  const stamp = session.updatedAt ?? session.createdAt;
  if (!stamp) return session.group;
  const then = new Date(stamp).getTime();
  if (Number.isNaN(then)) return session.group;
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const elapsed = startOfToday.getTime() - then;
  return elapsed < 0 ? "今天" : elapsed < 86_400_000 ? "昨天" : "更早";
}

export type Agent = {
  id: string;
  name: string;
  short: string;
  color: string;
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
    tagline: "本机 codex CLI",
    models: ["GPT-5.3-Codex", "GPT-5.3"],
    defaultModel: "GPT-5.3-Codex",
  },
  {
    id: "cursor",
    name: "Cursor Agent",
    short: "CU",
    color: "#9be2c0",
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
    tagline: "qoderclicn / ACP",
    models: ["Qwen3.5-Coder-Plus", "Claude Sonnet 4.5"],
    defaultModel: "Qwen3.5-Coder-Plus",
  },
  {
    id: "opencode",
    name: "OpenCode",
    short: "OC",
    color: "#f2b8b5",
    tagline: "opencode acp",
    models: ["DeepSeek V4", "Gemini 3 Pro", "Kimi K2.5"],
    defaultModel: "DeepSeek V4",
  },
];
