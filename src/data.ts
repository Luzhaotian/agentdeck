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
  /** cli = 本机命令行执行器；api = 通过 API Key 直连 */
  kind: "cli" | "api";
  tagline: string;
  models: string[];
  /** 展示名 -> CLI 的 --model 取值；缺省表示不传，跟随 CLI 自己的默认路由 */
  cliModels?: Record<string, string>;
  /** 该组「新建会话」默认选中的模型 */
  defaultModel: string;
};

/**
 * A provider from Settings, shaped as an Agent so the sidebar, model picker and
 * chat view can treat it exactly like a CLI executor. `id` is `provider:<id>`;
 * the daemon routes that prefix to its HTTP backend.
 */
export type ApiAgent = Agent & { kind: "api"; baseUrl: string; hasKey: boolean };

type ProviderLike = {
  id: string;
  name: string;
  models: string[];
  defaultModel: string;
  color?: string;
  baseUrl?: string;
  hasKey?: boolean;
};

/** Deterministic short badge text, so a provider keeps the same initials. */
function providerShort(name: string): string {
  const latin = name.replace(/[^a-zA-Z0-9]/g, "");
  if (latin.length >= 2) return latin.slice(0, 2).toUpperCase();
  return Array.from(name.trim()).slice(0, 2).join("") || "API";
}

export function agentFromProvider(provider: ProviderLike): ApiAgent {
  return {
    id: `provider:${provider.id}`,
    name: provider.name,
    short: providerShort(provider.name),
    color: provider.color || "#8fa8ff",
    kind: "api",
    tagline: provider.baseUrl ? `API Key · ${provider.baseUrl}` : "API Key 直连",
    models: provider.models.length ? provider.models : [provider.defaultModel],
    defaultModel: provider.defaultModel,
    baseUrl: provider.baseUrl ?? "",
    hasKey: provider.hasKey ?? true,
  };
}

/** A CLI agent plus every configured API provider, in display order. */
export function agentCatalog(providers: readonly ProviderLike[] = []): Agent[] {
  return [...agents, ...providers.map(agentFromProvider)];
}

/** Resolves an agent id (`claude`, `provider:abc`) against the full catalog. */
export function findAgent(id: string | undefined, providers: readonly ProviderLike[] = []): Agent {
  const catalog = agentCatalog(providers);
  return catalog.find((item) => item.id === id) ?? catalog[0];
}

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
];
