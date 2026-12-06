import { invoke } from "@tauri-apps/api/core";
import type { Message, Session } from "../data";

export type DaemonInfo = {
  port: number;
  token: string;
};

export type PermissionOption = { optionId: string; name: string; kind: string };

export type PermissionRequest = {
  id: number;
  /** UI session whose parked turn is waiting; used to route the reply. */
  session?: string;
  title: string;
  kind: string;
  options: PermissionOption[];
};

export type PromptHandlers = {
  onChunk: (text: string) => void;
  onDone: () => void;
  onError: (message: string) => void;
  onMeta?: (meta: { model?: string; cwd?: string }) => void;
  /** An ACP agent is parked waiting for an approval; the turn does not move until it is answered. */
  onPermission?: (request: PermissionRequest) => void;
  /**
   * The turn ended before an answer arrived: cancelled, crashed or timed out.
   * The card must go, or it would stay up for a turn that no longer exists.
   */
  onPermissionDrop?: () => void;
};

export type PromptOptions = {
  agent?: string;
  model?: string;
  cwd?: string;
  /** UI session id; lets an approval reply be matched to this parked turn. */
  session?: string;
  /** Absolute path of an isolated git worktree this turn should run in. */
  worktree?: string;
  /** Let the CLI run Bash/git/tests without a permission prompt. */
  autoApprove?: boolean;
  /** Inline provider config for `provider:<id>` sessions (API-key backends). */
  provider?: ProviderConfig;
  /** System prompt for API-key backends; CLIs ignore it. */
  system?: string;
};

export type ProviderProtocol = "openai" | "anthropic";

/** An API-key backend the user configured in Settings. */
export type ProviderConfig = {
  id: string;
  name: string;
  protocol: ProviderProtocol;
  baseUrl: string;
  apiKey: string;
  models: string[];
  defaultModel: string;
  color?: string;
  headers?: Record<string, string>;
  /**
   * True when the key lives in the OS keychain: the persisted JSON drops
   * apiKey, so without this flag the UI could not tell "configured" from
   * "empty". loadSettings fills apiKey back in on macOS, but the flag keeps
   * the state honest on every platform.
   */
  hasKey?: boolean;
};

/** What detection reports about a provider — never the key itself. */
export type DetectedProvider = Omit<ProviderConfig, "apiKey" | "headers"> & {
  hasKey: boolean;
};

export type Settings = { providers: ProviderConfig[] };

export type ModelList = { id: string; models: string[]; error?: string };

export type WorktreeResult =
  { ok: true; path: string; branch: string; repo: string } | { ok: false; error: string };

export type Snapshot = {
  sessions: Session[];
  messages: Record<string, Message[]>;
  /** Session that was open when the snapshot was taken, so a restart lands where you left off. */
  activeId?: string;
};

export type GitFile = {
  path: string;
  status: string;
  additions: number;
  deletions: number;
};

export type GitState = {
  repo: boolean;
  root?: string;
  branch?: string;
  ahead?: number;
  behind?: number;
  files: GitFile[];
  error?: string;
};

export type GitDiff = {
  ok: boolean;
  path?: string;
  patch: string;
  truncated: boolean;
  empty?: string;
  error?: string;
};

export type TaskStatus = "queued" | "running" | "done" | "failed" | "cancelled";

export type Task = {
  id: string;
  goal: string;
  title: string;
  detail: string;
  agent: string | null;
  status: TaskStatus;
  worktree?: { path: string; branch: string };
  result?: string;
  error?: string;
  merged?: boolean;
  createdAt: number;
  startedAt?: number;
  endedAt?: number;
};

export type TaskList = { tasks: Task[]; planning: boolean };
export type DetectedAgent = {
  id: string;
  name: string;
  binary: string;
  found: boolean;
  path: string | null;
  version: string | null;
  /** agentd has an adapter for this executor. */
  wired: boolean;
  /** adapter was verified end to end against a live CLI. */
  tested: boolean;
  /** Whether the CLI itself is logged in; "unknown" means no probe exists. */
  auth: "ok" | "missing" | "unknown";
  note?: string;
};

export type EnvInfo = {
  user: string;
  host: string;
  workspace: string;
  workspaceName: string;
  cwd: string;
  /** Branch of the daemon workspace, when it is a git repo. */
  branch?: string | null;
  version: string;
};

export type AgentDetection = {
  agents: DetectedAgent[];
  /** API-key backends from Settings; present even when no CLI is installed. */
  providers?: DetectedProvider[];
  env: EnvInfo | null;
  error?: string;
};

let infoPromise: Promise<DaemonInfo | null> | null = null;

/**
 * Port and token of the running sidecar.
 *
 * A miss is never cached. During a cold launch the sidecar needs a moment, and
 * a window left over from a killed daemon answers null forever — caching that
 * turned a transient miss into a permanently dead UI ("0 个执行器 / agentd 未
 * 连接") that only a relaunch could fix.
 */
/**
 * Same as getDaemonInfo, but asks Rust to start agentd again when the child it
 * spawned has died. The window cannot spawn a process itself, so a dead sidecar
 * used to mean "quit and reopen the app"; the retry loop uses this instead.
 */
export function ensureDaemonInfo() {
  infoPromise = invoke<DaemonInfo | null>("ensure_daemon")
    .catch(() => null)
    .then((info) => {
      if (!info || !info.port || !info.token) {
        infoPromise = null;
        return null;
      }
      return info;
    });
  return infoPromise;
}

export function getDaemonInfo() {
  if (!infoPromise) {
    infoPromise = invoke<DaemonInfo | null>("daemon_info")
      .catch(() => null)
      .then((info) => {
        if (!info || !info.port || !info.token) {
          infoPromise = null;
          return null;
        }
        return info;
      });
  }
  return infoPromise;
}

/** Poll for a live sidecar; used by the cold-start retry loop. */
export async function waitForDaemon(timeoutMs = 20000): Promise<DaemonInfo | null> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const info = await ensureDaemonInfo();
    if (info) return info;
    if (Date.now() >= deadline) return null;
    await new Promise((resolve) => window.setTimeout(resolve, 400));
  }
}

function waitOpen(socket: WebSocket, timeoutMs = 5000) {
  return new Promise<void>((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error("连接 agentd 超时")), timeoutMs);
    socket.onopen = () => {
      window.clearTimeout(timer);
      resolve();
    };
    socket.onerror = () => {
      window.clearTimeout(timer);
      reject(new Error("agentd 连接失败"));
    };
  });
}

export async function loadAppState(): Promise<Snapshot | null> {
  const info = await getDaemonInfo();
  if (!info) return null;
  const socket = new WebSocket(
    `ws://127.0.0.1:${info.port}/ws?token=${encodeURIComponent(info.token)}`,
  );
  try {
    await waitOpen(socket);
  } catch {
    socket.close();
    return null;
  }

  return new Promise((resolve) => {
    const timer = window.setTimeout(() => {
      socket.close();
      resolve(null);
    }, 4000);

    socket.onmessage = (event) => {
      try {
        const payload = JSON.parse(String(event.data));
        if (payload.type === "state") {
          window.clearTimeout(timer);
          socket.close();
          const snapshot = payload.snapshot as Snapshot | null;
          if (
            snapshot &&
            Array.isArray(snapshot.sessions) &&
            snapshot.sessions.length > 0 &&
            snapshot.messages &&
            typeof snapshot.messages === "object"
          ) {
            resolve(snapshot);
          } else {
            resolve(null);
          }
        }
      } catch {
        /* ignore */
      }
    };

    socket.send(JSON.stringify({ type: "load" }));
  });
}

export async function saveAppState(snapshot: Snapshot): Promise<boolean> {
  const info = await getDaemonInfo();
  if (!info) return false;
  const socket = new WebSocket(
    `ws://127.0.0.1:${info.port}/ws?token=${encodeURIComponent(info.token)}`,
  );
  try {
    await waitOpen(socket);
  } catch {
    socket.close();
    return false;
  }

  return new Promise((resolve) => {
    const timer = window.setTimeout(() => {
      socket.close();
      resolve(false);
    }, 6000);

    socket.onmessage = (event) => {
      try {
        const payload = JSON.parse(String(event.data));
        if (payload.type === "saved") {
          window.clearTimeout(timer);
          socket.close();
          resolve(Boolean(payload.ok));
        }
      } catch {
        /* ignore */
      }
    };

    socket.send(JSON.stringify({ type: "save", ...snapshot }));
  });
}

function wsRequest<T>(payload: unknown, expect: string, timeoutMs = 4000): Promise<T | null> {
  return getDaemonInfo().then((info) => {
    if (!info) return null;
    return new Promise<T | null>((resolve) => {
      const socket = new WebSocket(
        `ws://127.0.0.1:${info.port}/ws?token=${encodeURIComponent(info.token)}`,
      );
      let settled = false;
      const finish = (value: T | null) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        try {
          socket.close();
        } catch {
          /* noop */
        }
        resolve(value);
      };
      const timer = window.setTimeout(() => finish(null), timeoutMs);
      socket.onopen = () => socket.send(JSON.stringify(payload));
      // The socket closes as soon as the reply is in; that is the normal path,
      // not a failure, so never let it reject the request.
      socket.onmessage = (event) => {
        try {
          const data = JSON.parse(String(event.data));
          if (data?.type === expect) finish(data as T);
        } catch {
          /* ignore */
        }
      };
      socket.onerror = () => finish(null);
    });
  });
}

/** Asks agentd which agent CLIs are actually installed on this machine. */
/**
 * Long-lived subscription for the task board: the daemon pushes a fresh list
 * on every change. It reconnects on its own because the sidecar can restart
 * underneath the window.
 */
export function watchTasks(onChange: (list: TaskList) => void): () => void {
  let stopped = false;
  let socket: WebSocket | null = null;
  let timer: number | null = null;

  const connect = async () => {
    if (stopped) return;
    const info = await getDaemonInfo();
    if (stopped) return;
    if (!info) {
      timer = window.setTimeout(() => void connect(), 2500);
      return;
    }
    socket = new WebSocket(
      `ws://127.0.0.1:${info.port}/ws?token=${encodeURIComponent(info.token)}`,
    );
    socket.onopen = () => socket?.send(JSON.stringify({ type: "tasks" }));
    socket.onmessage = (event) => {
      try {
        const data = JSON.parse(String(event.data));
        if (data?.type !== "tasks") return;
        onChange({
          tasks: Array.isArray(data.tasks) ? data.tasks : [],
          planning: Boolean(data.planning),
        });
      } catch {
        /* ignore malformed frames */
      }
    };
    socket.onclose = () => {
      socket = null;
      if (!stopped) timer = window.setTimeout(() => void connect(), 2500);
    };
    socket.onerror = () => {
      try {
        socket?.close();
      } catch {
        /* noop */
      }
    };
  };

  void connect();
  return () => {
    stopped = true;
    if (timer) window.clearTimeout(timer);
    try {
      socket?.close();
    } catch {
      /* noop */
    }
  };
}

export type OrchestrateResult = { ok: boolean; error?: string; tasks?: Task[]; planning?: boolean };

export async function dispatchGoal(goal: string, autoApprove: boolean) {
  // Planning spawns a CLI and can legitimately take a couple of minutes.
  return wsRequest<OrchestrateResult>(
    { type: "orchestrate", goal, autoApprove },
    "orchestrate-result",
    240_000,
  );
}

export async function cancelTask(id: string) {
  return wsRequest<{ ok: boolean; error?: string; tasks?: Task[] }>(
    { type: "task-cancel", id },
    "task-cancel-result",
    10_000,
  );
}

export async function discardTask(id: string) {
  return wsRequest<{ ok: boolean; error?: string; tasks?: Task[] }>(
    { type: "task-discard", id },
    "task-discard-result",
    30_000,
  );
}

export async function mergeTask(id: string) {
  return wsRequest<{ ok: boolean; error?: string; tasks?: Task[] }>(
    { type: "task-merge", id },
    "task-merge-result",
    60_000,
  );
}

export async function clearFinishedTasks() {
  return wsRequest<{ tasks?: Task[] }>({ type: "tasks-clear" }, "tasks", 10_000);
}
export async function loadAgents(): Promise<AgentDetection | null> {
  const reply = await wsRequest<AgentDetection>({ type: "agents" }, "agents", 8000);
  return reply ?? null;
}

/** Reads the API-key providers saved in the daemon's settings table. */
export async function loadSettings(): Promise<Settings | null> {
  const reply = await wsRequest<{ settings: Settings }>({ type: "settings-get" }, "settings");
  return reply?.settings ?? null;
}

/** Persists providers (including keys) and returns what the daemon stored. */
export async function saveSettings(settings: Settings): Promise<Settings | null> {
  const reply = await wsRequest<{ settings: Settings }>(
    { type: "settings-save", settings },
    "settings",
    8000,
  );
  return reply?.settings ?? null;
}

/** Asks a provider's own API which model ids it offers (no key is stored). */
export async function loadProviderModels(provider: ProviderConfig): Promise<ModelList | null> {
  return wsRequest<ModelList>({ type: "provider-models", provider }, "provider-models", 20_000);
}

export type HistoryTurn = { role: "user" | "assistant"; text: string };

export type HistorySession = {
  id: string;
  agent: "claude" | "codex" | "cursor";
  title: string;
  file: string;
  updatedAt: string;
  turnCount: number;
};

export type HistoryThread = HistorySession & { turns: HistoryTurn[] };

/** Lists transcripts Claude Code / Codex / Cursor already wrote for this cwd. */
export async function loadHistory(cwd?: string): Promise<HistorySession[] | null> {
  const reply = await wsRequest<{ sessions: HistorySession[] }>(
    { type: "history", cwd },
    "history",
    8000,
  );
  return reply?.sessions ?? null;
}

/** Re-reads one transcript so it can become an AgentDeck session. */
export async function importHistory(
  id: string,
): Promise<{ thread: HistoryThread | null; error?: string } | null> {
  return wsRequest<{ thread: HistoryThread | null; error?: string }>(
    { type: "history-import", id },
    "history-imported",
    20_000,
  );
}

/** Reads the working tree state of the daemon's workspace from git. */
export async function loadGitState(cwd?: string): Promise<GitState | null> {
  const reply = await wsRequest<{ state: GitState }>({ type: "git", cwd }, "git-state");
  return reply?.state ?? null;
}

/** Reads one file's patch against HEAD (untracked files come back as new). */
export async function loadGitDiff(path: string, cwd?: string): Promise<GitDiff | null> {
  const reply = await wsRequest<{ diff: GitDiff }>({ type: "git-diff", path, cwd }, "git-diff");
  return reply?.diff ?? null;
}

/** Creates a throwaway worktree + branch (`agentdeck/run-<stamp>`) for one run. */
export async function createWorktree(cwd?: string): Promise<WorktreeResult | null> {
  const reply = await wsRequest<{ result: WorktreeResult }>(
    { type: "worktree-create", cwd },
    "worktree",
    20000,
  );
  return reply?.result ?? null;
}

/** Removes a worktree agentd created, and deletes its branch. */
export async function removeWorktree(
  path: string,
  branch: string,
  cwd?: string,
): Promise<WorktreeResult | null> {
  const reply = await wsRequest<{ result: WorktreeResult }>(
    { type: "worktree-remove", path, branch, cwd },
    "worktree-removed",
    20000,
  );
  return reply?.result ?? null;
}

/**
 * Answers an ACP permission request. `null` refuses. This is a separate short
 * socket because the request arrives on the streaming one, which stays parked.
 */
export async function replyPermission(
  id: number,
  optionId: string | null,
  session?: string,
): Promise<boolean> {
  const reply = await wsRequest<{ answered: boolean }>(
    { type: "permission-reply", id, optionId, session },
    "permission-ack",
    5000,
  );
  return reply?.answered === true;
}

/**
 * Opens a short-lived WebSocket to agentd for one prompt and streams chunks.
 * Resolves with a disposer that cancels the stream.
 */
export async function promptDaemon(
  text: string,
  handlers: PromptHandlers,
  options: PromptOptions = {},
): Promise<() => void> {
  const info = await getDaemonInfo();
  if (!info) throw new Error("agentd sidecar 未启动");

  const socket = new WebSocket(
    `ws://127.0.0.1:${info.port}/ws?token=${encodeURIComponent(info.token)}`,
  );
  let settled = false;
  let opened = false;

  const fail = (message: string) => {
    if (settled) return;
    settled = true;
    window.clearTimeout(timeout);
    try {
      socket.close();
    } catch {
      /* noop */
    }
    handlers.onPermissionDrop?.();
    handlers.onError(message);
  };

  const timeout = window.setTimeout(() => {
    if (!opened) fail("连接 agentd 超时");
  }, 5000);

  socket.onopen = () => {
    opened = true;
    socket.send(
      JSON.stringify({
        type: "prompt",
        text,
        agent: options.agent,
        model: options.model,
        cwd: options.cwd,
        worktree: options.worktree,
        autoApprove: options.autoApprove === true,
        session: options.session,
        provider: options.provider,
        system: options.system,
      }),
    );
  };

  socket.onmessage = (event) => {
    let payload: {
      type?: string;
      text?: string;
      message?: string;
      model?: string;
      cwd?: string;
      session?: string;
      id?: number;
      title?: string;
      kind?: string;
      options?: PermissionOption[];
    };
    try {
      payload = JSON.parse(String(event.data));
    } catch {
      return;
    }
    if (payload.type === "chunk") {
      handlers.onChunk(String(payload.text ?? ""));
    } else if (payload.type === "meta") {
      handlers.onMeta?.({ model: payload.model, cwd: payload.cwd });
    } else if (payload.type === "permission") {
      handlers.onPermission?.({
        id: Number(payload.id ?? 0),
        session: payload.session,
        title: String(payload.title ?? "权限请求"),
        kind: String(payload.kind ?? ""),
        options: payload.options ?? [],
      });
    } else if (payload.type === "done") {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeout);
      // The daemon has already settled any card it showed; a no-op when none
      // exists, and a safety net when one arrived just before "done".
      handlers.onPermissionDrop?.();
      socket.close();
      handlers.onDone();
    } else if (payload.type === "error") {
      fail(String(payload.message ?? "agentd 返回错误"));
    }
  };

  socket.onerror = () => fail("agentd 连接失败");
  socket.onclose = () => {
    if (!settled) fail("agentd 连接已关闭");
  };

  return () => {
    if (settled) return;
    settled = true;
    window.clearTimeout(timeout);
    try {
      socket.send(JSON.stringify({ type: "cancel" }));
    } catch {
      /* socket already closing */
    }
    // Give agentd a beat to deliver "done" before tearing the socket down; the
    // daemon also kills the child when the socket closes.
    window.setTimeout(() => {
      try {
        socket.close();
      } catch {
        /* noop */
      }
    }, 400);
  };
}
