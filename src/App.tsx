import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChatView } from "./components/ChatView";
import { ApprovalCard } from "./components/ApprovalCard";
import { Composer } from "./components/Composer";
import { ContextPanel } from "./components/ContextPanel";
import { HandoffDialog, type HandoffMode } from "./components/HandoffDialog";
import { HistoryDialog } from "./components/HistoryDialog";
import { SettingsDialog } from "./components/SettingsDialog";
import { Sidebar } from "./components/Sidebar";
import { Titlebar } from "./components/Titlebar";
import type { Agent, Message, Session } from "./data";
import { agentCatalog, agents } from "./data";
import { buildPrompt, isQuotaError, messageText } from "./lib/context";
import {
  cancelTask,
  clearFinishedTasks,
  createWorktree,
  discardTask,
  dispatchGoal,
  getDaemonInfo,
  importHistory,
  loadAgents,
  loadAppState,
  loadGitState,
  loadHistory,
  loadProviderModels,
  loadSettings,
  mergeTask,
  promptDaemon,
  removeWorktree,
  replyPermission,
  saveAppState,
  saveSettings,
  ensureDaemonInfo,
  waitForDaemon,
  watchTasks,
} from "./lib/daemon";
import type {
  DetectedAgent,
  EnvInfo,
  HistorySession,
  PermissionRequest,
  ProviderConfig,
  Task,
} from "./lib/daemon";
import { isTauri, nowTime } from "./lib/env";

function makeId() {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : String(Date.now()) + Math.random().toString(16).slice(2);
}

function replyFor(text: string): string {
  if (/e2e|playwright|测试/i.test(text)) {
    return "好，我先把 OAuth 回跳场景补进 Playwright，再跑一遍现有用例。失败的话我会把 trace 和复现步骤一起贴出来。";
  }
  return "收到。我先确认现有实现和测试覆盖，再动手改；完成后把 diff、验证结果和剩余风险一起给你。";
}

const fallbackSession: Session = {
  id: "boot",
  title: "还没有会话",
  preview: "从左侧选一个执行器开始",
  agent: "claude",
  model: "Claude Sonnet 4.5",
  time: nowTime(),
  group: "今天",
  state: "idle",
};

/**
 * Sent to API-key backends. Unlike the CLIs they have no filesystem, so the
 * prompt must not imply they will edit code they cannot see.
 */
const API_SYSTEM_PROMPT =
  "你是 AgentDeck 桌面端里通过 API Key 直连的对话模型。你可以看到本会话的历史记录与交接摘要，" +
  "但没有读写本机文件或执行命令的能力。请基于给出的上下文直接回答；如果任务需要改代码或跑命令，" +
  "说明需要切换到同一窗口里的 CLI 执行器（Claude Code / Codex / Cursor Agent 等）。不要复述上下文。";

function buildSession(meta: Agent): Session {
  const now = new Date().toISOString();
  return {
    id: "s" + Date.now() + Math.random().toString(16).slice(2, 6),
    title: "未命名会话",
    preview: meta.tagline,
    agent: meta.id,
    model: meta.defaultModel,
    time: nowTime(),
    group: "今天",
    state: "idle",
    createdAt: now,
    updatedAt: now,
  };
}

export default function App() {
  const [sessions, setSessions] = useState<Session[]>([]);
  const [activeId, setActiveId] = useState("");
  const [messages, setMessages] = useState<Record<string, Message[]>>({});
  const [detection, setDetection] = useState<Record<string, DetectedAgent> | null>(null);
  // API-key providers from Settings. Kept separate from `detection` because it
  // is authoritative for the model list while detection is a CLI probe cache.
  const [providers, setProviders] = useState<ProviderConfig[]>([]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [discovered, setDiscovered] = useState<Record<string, string[]>>({});
  const [discoverBusy, setDiscoverBusy] = useState<Record<string, boolean>>({});
  const [env, setEnv] = useState<EnvInfo | null>(null);
  const [pending, setPending] = useState<Record<string, boolean>>({});
  const [collapsed, setCollapsed] = useState(false);
  const [contextOpen, setContextOpen] = useState(true);
  const [agentId, setAgentId] = useState("claude");
  const [model, setModel] = useState("Claude Sonnet 4.5");
  const [handoff, setHandoff] = useState<{ open: boolean; mode: HandoffMode }>({
    open: false,
    mode: "import",
  });
  const [quota, setQuota] = useState<Record<string, boolean>>({});
  const [notice, setNotice] = useState<string | null>(null);
  const [hydrated, setHydrated] = useState(!isTauri);
  // True while the sidecar cannot be reached; the UI then offers a retry
  // instead of sitting on "0 个执行器" with no way out.
  const [daemonDown, setDaemonDown] = useState(false);
  const [daemonBusy, setDaemonBusy] = useState(false);
  const [git, setGit] = useState<{ branch: string; count: number } | null>(null);
  const [worktreeBusy, setWorktreeBusy] = useState(false);
  // Opt-in per app run: a fresh launch is always back to "edits only", because
  // auto-approving Bash is the one switch that lets an agent run arbitrary
  // commands, so it should not be sticky without the user seeing it.
  const [autoApprove, setAutoApprove] = useState(false);
  // ACP agents stop mid-turn for permission; the turn is parked until answered.
  const [permissions, setPermissions] = useState<PermissionRequest[]>([]);
  // Task board: the daemon owns the queue, this window only mirrors it.
  const [tasks, setTasks] = useState<Task[]>([]);
  const [taskPlanning, setTaskPlanning] = useState(false);
  const [taskBusy, setTaskBusy] = useState(false);
  // Transcripts the other CLIs already wrote for this workspace.
  const [history, setHistory] = useState<HistorySession[]>([]);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  // Session ids that came from a transcript, so re-importing selects the same one.
  const [imported, setImported] = useState<Record<string, string>>({});

  const cancelRef = useRef<Map<string, () => void>>(new Map());
  const savedRef = useRef<string>("");
  const hydratedRef = useRef(hydrated);

  // CLIs + configured API providers, so the sidebar, picker and badges all
  // resolve `provider:<id>` exactly like a built-in executor.
  const catalog = useMemo<Agent[]>(() => agentCatalog(providers), [providers]);

  const activeSession = useMemo(
    () => sessions.find((item) => item.id === activeId) ?? sessions[0] ?? fallbackSession,
    [sessions, activeId],
  );
  const activeMessages = messages[activeId] ?? [];
  const busy = pending[activeId] ?? false;
  const quotaBlocked = quota[activeId] ?? false;

  const refreshDetection = useCallback(async () => {
    if (!isTauri) return false;
    // A dead sidecar cannot be revived by retrying a socket: ask Rust for a
    // live one first (it respawns the child when the previous one exited).
    if (!(await ensureDaemonInfo())) {
      setDaemonDown(true);
      return false;
    }
    const result = await loadAgents();
    if (!result) {
      setDaemonDown(true);
      return false;
    }
    const map: Record<string, DetectedAgent> = {};
    for (const agent of result.agents) map[agent.id] = agent;
    setDetection(map);
    if (result.env) setEnv(result.env);
    setDaemonDown(false);
    return true;
  }, []);

  useEffect(() => {
    let cancelled = false;
    let timer = 0;
    const tick = async () => {
      const ok = await refreshDetection();
      if (cancelled) return;
      // A miss means the sidecar is not up yet (cold start) or died: retry in
      // seconds rather than the regular minute, so the window heals itself.
      timer = window.setTimeout(tick, ok ? 60000 : 2500);
    };
    void tick();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [refreshDetection]);

  /* ------------------------------------------------------------------- tasks */
  useEffect(() => {
    if (!isTauri) return;
    // A long-lived subscription: reconnects on its own when the sidecar
    // restarts, so the board heals without a window reload.
    return watchTasks((list) => {
      setTasks(list.tasks);
      setTaskPlanning(list.planning);
    });
  }, []);

  /* ---------------------------------------------------------------- settings */
  useEffect(() => {
    if (!isTauri) return;
    void loadSettings().then((settings) => {
      if (settings?.providers?.length) setProviders(settings.providers);
    });
  }, []);

  /* ---------------------------------------------------------------- hydrate */
  const hydrate = useCallback(async () => {
    // Distinguish "no sidecar yet" from "no history yet": only the former is
    // worth retrying, and a fresh install must still unlock saving.
    const info = await getDaemonInfo();
    if (!info) return false;

    const snapshot = await loadAppState();
    if (snapshot) {
      // Older builds shipped s1..s6 as demo sessions; they were never real CLI
      // runs, so drop them (and their transcripts) on load.
      const isDemo = (id: string) => /^s[1-6]$/.test(id);
      const realSessions = snapshot.sessions.filter((item) => !isDemo(item.id));
      const realMessages: Record<string, Message[]> = {};
      for (const [key, value] of Object.entries(snapshot.messages)) {
        if (!isDemo(key)) realMessages[key] = value;
      }
      // A turn cannot survive a restart: whatever was "running" in the saved
      // snapshot lost its socket (and its child process) with the old window,
      // so it is idle now. Without this the sidebar keeps a phantom LIVE dot
      // and the composer refuses to send.
      const revived = realSessions.map((item) =>
        item.state === "running" ? { ...item, state: "idle" as const } : item,
      );
      setSessions(revived);
      setMessages(realMessages);
      const last = revived.find((item) => item.id === snapshot.activeId);
      const first = last ?? revived[0];
      if (first) {
        setActiveId(first.id);
        setAgentId(first.agent);
        setModel(first.model);
      }
    }
    hydratedRef.current = true;
    setHydrated(true);
    return true;
  }, []);

  useEffect(() => {
    if (!isTauri) return;
    void hydrate();
  }, [hydrate]);

  // Cold starts: history is only readable once the sidecar answers, so retry
  // until it does instead of showing an empty deck forever.
  useEffect(() => {
    if (!isTauri || hydrated) return;
    const timer = window.setTimeout(() => void hydrate(), daemonDown ? 1500 : 4000);
    return () => window.clearTimeout(timer);
  }, [hydrated, daemonDown, hydrate]);

  const retryDaemon = useCallback(async () => {
    setDaemonBusy(true);
    try {
      const info = await waitForDaemon(6000);
      if (!info) setNotice("还是连不上 agentd：进程没起来，或者它刚崩了。");
      await refreshDetection();
      await hydrate();
    } finally {
      setDaemonBusy(false);
    }
  }, [refreshDetection, hydrate]);

  /* ------------------------------------------------------------------- save */
  useEffect(() => {
    if (!isTauri || !hydrated) return;
    const payload = JSON.stringify({ sessions, messages, activeId });
    if (payload === savedRef.current) return;
    const timer = window.setTimeout(() => {
      savedRef.current = payload;
      void saveAppState({ sessions, messages, activeId }).then((ok) => {
        if (!ok) setNotice("持久化失败：agentd 没有确认写入 SQLite");
      });
    }, 700);
    return () => window.clearTimeout(timer);
  }, [sessions, messages, activeId, hydrated]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 4200);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const selectSession = (id: string) => {
    setActiveId(id);
    const target = sessions.find((item) => item.id === id);
    if (target) {
      setAgentId(target.agent);
      setModel(target.model);
    }
  };

  const usableAgent = (id?: string) => {
    if (id) {
      const found = catalog.find((item) => item.id === id);
      if (found) return found;
    }
    return (
      catalog.find((item) => item.kind === "api") ??
      catalog.find((item) => detection?.[item.id]?.wired) ??
      catalog.find((item) => detection?.[item.id]?.found) ??
      catalog[0] ??
      agents[0]
    );
  };

  const refreshHistory = useCallback(async () => {
    if (!isTauri) return;
    setHistoryLoading(true);
    setHistoryError(null);
    const list = await loadHistory();
    if (list) {
      setHistory(list);
    } else {
      setHistory([]);
      setHistoryError("agentd 没有响应，稍后再试。");
    }
    setHistoryLoading(false);
  }, []);

  const openHistory = () => {
    setHistoryOpen(true);
    void refreshHistory();
  };

  // The sidebar shows how many transcripts are importable, so the count has to
  // be known before the dialog is opened: refresh once the deck is live, then
  // occasionally (the other CLIs write new files while we sit here).
  useEffect(() => {
    if (!isTauri || !hydrated || daemonDown) return;
    void refreshHistory();
    const timer = window.setInterval(() => void refreshHistory(), 120000);
    return () => window.clearInterval(timer);
  }, [hydrated, daemonDown, refreshHistory]);

  const clock = (iso: string) => {
    const at = new Date(iso);
    if (Number.isNaN(at.getTime())) return nowTime();
    return at.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false });
  };

  // Turns a transcript the other CLIs wrote into something AgentDeck can use.
  // "session" makes it a normal conversation; "handoff" keeps it out of the
  // sidebar and attaches its summary to the session that is open right now.
  const handleHistoryImport = async (keys: string[], mode: "session" | "handoff" = "session") => {
    const created: Array<{ session: Session; messages: Message[] }> = [];
    const attached: string[] = [];
    const target = activeId;
    let lastId = "";
    let total = 0;

    for (const key of keys) {
      const reply = await importHistory(key);
      const thread = reply?.thread ?? null;
      if (!thread) {
        setNotice(reply?.error ?? "导入失败：读不到这条记录。");
        continue;
      }
      const meta = usableAgent(thread.agent);
      const sameId = imported[key];
      const duplicated =
        (sameId ? sessions.find((item) => item.id === sameId) : undefined) ??
        sessions.find((item) => item.agent === thread.agent && item.title === thread.title);

      if (duplicated) {
        if (mode === "handoff") {
          attached.push(duplicated.id);
          continue;
        }
        // It was imported earlier as a handoff source only: promote it into the
        // sidebar instead of creating a second copy of the same transcript.
        if (duplicated.hidden) {
          setSessions((prev) =>
            prev.map((item) => {
              if (item.id !== duplicated.id) return item;
              const { hidden: _hidden, ...rest } = item;
              return rest;
            }),
          );
        }
        lastId = duplicated.id;
        continue;
      }

      const turns: Message[] = thread.turns.map((turn) => ({
        id: makeId(),
        role: turn.role,
        time: clock(thread.updatedAt),
        blocks: [{ kind: "text", text: turn.text }],
      }));
      const lastReply = [...thread.turns].reverse().find((turn) => turn.role === "assistant");
      const session: Session = {
        ...buildSession(meta),
        id: "h" + Date.now().toString(36) + Math.random().toString(16).slice(2, 6),
        title: thread.title,
        agent: thread.agent,
        model: meta.defaultModel,
        createdAt: thread.updatedAt,
        updatedAt: thread.updatedAt,
        preview: (lastReply?.text ?? meta.tagline).replace(/\s+/g, " ").slice(0, 60),
        ...(mode === "handoff" ? { hidden: true as const } : {}),
      };
      created.push({ session, messages: turns });
      setImported((prev) => ({ ...prev, [key]: session.id }));
      total += turns.length;

      if (mode === "handoff") attached.push(session.id);
      else lastId = session.id;
    }

    if (created.length > 0) {
      setSessions((prev) => [...created.map((item) => item.session), ...prev]);
      setMessages((prev) => {
        const next = { ...prev };
        for (const item of created) next[item.session.id] = item.messages;
        return next;
      });
      void refreshHistory();
    }

    if (mode === "handoff") {
      if (attached.length > 0 && target) {
        setSessions((prev) =>
          prev.map((item) =>
            item.id === target
              ? { ...item, handoffs: Array.from(new Set([...(item.handoffs ?? []), ...attached])) }
              : item,
          ),
        );
        setNotice(`已把 ${attached.length} 份本机历史接进当前会话，下一轮请求生效`);
      } else if (attached.length === 0) {
        setNotice("选中的记录没读出来，先刷新再试。");
      }
    } else if (created.length > 0) {
      setNotice(`已导入 ${created.length} 份记录，共 ${total} 条消息`);
    } else if (lastId) {
      setNotice("这些记录之前已经导入过了，已帮你切过去。");
    }

    if (lastId) setActiveId(lastId);
    setHistoryOpen(false);
  };

  const newSession = (nextAgent = agentId) => {
    const meta = usableAgent(nextAgent);
    const session = buildSession(meta);
    const id = session.id;
    setSessions((prev) => [session, ...prev]);
    setMessages((prev) => ({ ...prev, [id]: [] }));
    setActiveId(id);
    setAgentId(meta.id);
    setModel(meta.defaultModel);
    setNotice(`已用 ${meta.name} 新建会话，可点「引入上下文」带走旧记录`);
  };

  const changeModel = (nextAgent: string, nextModel: string) => {
    setAgentId(nextAgent);
    setModel(nextModel);
    setSessions((prev) =>
      prev.map((item) =>
        item.id === activeId
          ? {
              ...item,
              agent: nextAgent,
              model: nextModel,
              updatedAt: new Date().toISOString(),
            }
          : item,
      ),
    );
  };

  /** Rename from the sidebar. An empty name is a no-op, not a wipe. */
  const renameSession = (id: string, title: string) => {
    const clean = title.trim().slice(0, 80);
    if (!clean) return;
    setSessions((prev) =>
      prev.map((item) =>
        item.id === id ? { ...item, title: clean, updatedAt: new Date().toISOString() } : item,
      ),
    );
  };

  const deleteSession = (id: string) => {
    const dispose = cancelRef.current.get(id);
    if (dispose) {
      dispose();
      cancelRef.current.delete(id);
    }
    const rest = sessions.filter((item) => item.id !== id);
    setSessions(rest);
    setMessages((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    setPending((prev) => {
      if (!prev[id]) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
    setPermissions((prev) => prev.filter((request) => request.session !== id));
    if (activeId === id) {
      const next = rest[0];
      setActiveId(next?.id ?? "");
      if (next) {
        setAgentId(next.agent);
        setModel(next.model);
      }
    }
    setNotice("已删除这个会话，聊天记录也一起清掉了。");
  };

  const finishTurn = (targetId: string) => {
    cancelRef.current.delete(targetId);
    setPending((prev) => ({ ...prev, [targetId]: false }));
    setSessions((prev) =>
      prev.map((item) => (item.id === targetId ? { ...item, state: "idle" } : item)),
    );
  };

  const runMock = (targetId: string, text: string) => {
    window.setTimeout(() => {
      const assistantMessage: Message = {
        id: makeId(),
        role: "assistant",
        time: nowTime(),
        blocks: [{ kind: "text", text: replyFor(text) }],
      };
      setMessages((prev) => ({
        ...prev,
        [targetId]: [...(prev[targetId] ?? []), assistantMessage],
      }));
      finishTurn(targetId);
    }, 1100);
  };

  const send = (text: string) => {
    if (busy) return;
    let targetId = activeId;
    let targetSession = sessions.find((item) => item.id === targetId);
    if (!targetSession) {
      // Nothing selected yet: the first message starts a session with a real CLI.
      const meta = usableAgent();
      targetSession = buildSession(meta);
      targetId = targetSession.id;
      setSessions((prev) => [targetSession as Session, ...prev]);
      setActiveId(targetId);
      setAgentId(meta.id);
      setModel(meta.defaultModel);
    }
    const userMessage: Message = {
      id: makeId(),
      role: "user",
      time: nowTime(),
      blocks: [{ kind: "text", text }],
    };

    // The transcript sent to the CLI is the conversation *before* this turn;
    // buildPrompt appends the current request itself, so passing the new user
    // message too would send the same question twice.
    const history = messages[targetId] ?? [];
    const startsConversation = history.length === 0;

    setMessages((prev) => ({
      ...prev,
      [targetId]: [...(prev[targetId] ?? []), userMessage],
    }));
    setPending((prev) => ({ ...prev, [targetId]: true }));
    setSessions((prev) =>
      prev.map((item) =>
        item.id === targetId
          ? {
              ...item,
              // The first message is the best title a session will ever get.
              title: startsConversation ? text.slice(0, 32) : item.title,
              state: "running",
              preview: text.slice(0, 46),
              time: nowTime(),
              updatedAt: new Date().toISOString(),
            }
          : item,
      ),
    );
    setQuota((prev) => (prev[targetId] ? { ...prev, [targetId]: false } : prev));

    if (!isTauri) {
      runMock(targetId, text);
      return;
    }

    const assistantId = makeId();
    setMessages((prev) => ({
      ...prev,
      [targetId]: [
        ...(prev[targetId] ?? []),
        {
          id: assistantId,
          role: "assistant",
          time: nowTime(),
          blocks: [{ kind: "text", text: "" }],
        },
      ],
    }));

    const updateAssistant = (next: (current: string) => string) => {
      setMessages((prev) => ({
        ...prev,
        [targetId]: (prev[targetId] ?? []).map((message) => {
          if (message.id !== assistantId) return message;
          const block = message.blocks[0];
          const current = block && block.kind === "text" ? block.text : "";
          return { ...message, blocks: [{ kind: "text", text: next(current) }] };
        }),
      }));
    };

    const meta = catalog.find((item) => item.id === targetSession.agent);
    const isApi = meta?.kind === "api";
    // CLIs take a --model flag mapped from the display name; API providers take
    // the id verbatim, which is also how custom/vendor-specific models work.
    const cliModel = isApi ? targetSession.model : meta?.cliModels?.[targetSession.model];
    const provider = isApi
      ? providers.find((item) => `provider:${item.id}` === targetSession.agent)
      : undefined;
    const prompt = buildPrompt(text, {
      messages: history,
      allMessages: messages,
      sessions,
      handoffs: targetSession.handoffs ?? [],
      catalog,
    });

    void promptDaemon(
      prompt,
      {
        onChunk: (chunk) => updateAssistant((current) => current + chunk),
        onMeta: (info) => {
          if (!info.model) return;
          setSessions((prev) =>
            prev.map((item) =>
              item.id === targetId ? { ...item, model: info.model ?? item.model } : item,
            ),
          );
          setModel(info.model);
        },
        onPermission: (request) =>
          setPermissions((prev) => [
            ...prev.filter((item) => item.id !== request.id),
            // Session comes from the socket; keep targetId as a fallback so the
            // reply is still routed when the daemon omitted it.
            { ...request, session: request.session ?? targetId },
          ]),
        // Only this session's cards belong to this turn; another session may be
        // parked behind its own card and must not be dismissed by our done.
        onPermissionDrop: () =>
          setPermissions((prev) => prev.filter((item) => item.session !== targetId)),
        onDone: () => finishTurn(targetId),
        onError: (message) => {
          updateAssistant((current) => (current ? current + "\n\n" : "") + "⚠️ " + message);
          if (isQuotaError(message)) {
            setQuota((prev) => ({ ...prev, [targetId]: true }));
          }
          finishTurn(targetId);
        },
      },
      {
        agent: targetSession.agent,
        model: cliModel,
        worktree: targetSession.worktree?.path,
        autoApprove,
        session: targetId,
        provider,
        system: isApi ? API_SYSTEM_PROMPT : undefined,
      },
    )
      .then((dispose) => {
        cancelRef.current.set(targetId, dispose);
      })
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        updateAssistant((current) => (current ? current + "\n\n" : "") + "⚠️ " + message);
        finishTurn(targetId);
      });
  };

  const answerPermission = (id: number, optionId: string | null) => {
    const request = permissions.find((item) => item.id === id);
    setPermissions((prev) => prev.filter((item) => item.id !== id));
    void replyPermission(id, optionId, request?.session ?? activeId).then((answered) => {
      if (!answered) setNotice("这条审批已经失效（执行器那一轮可能已经结束）");
    });
  };

  const toggleWorktree = async () => {
    if (!activeId || worktreeBusy) return;
    if (activeSession.worktree) {
      setWorktreeBusy(true);
      const result = await removeWorktree(
        activeSession.worktree.path,
        activeSession.worktree.branch,
      );
      setWorktreeBusy(false);
      if (!result?.ok) {
        setNotice(
          `移除工作树失败：${result && "error" in result ? result.error : "agentd 没有响应"}`,
        );
        return;
      }
      setSessions((prev) =>
        prev.map((item) => (item.id === activeId ? { ...item, worktree: undefined } : item)),
      );
      setNotice("已退出隔离工作树，之后的回合回到主工作区");
      return;
    }
    setWorktreeBusy(true);
    const result = await createWorktree();
    setWorktreeBusy(false);
    if (!result?.ok) {
      setNotice(
        `创建隔离工作树失败：${result && "error" in result ? result.error : "agentd 没有响应"}`,
      );
      return;
    }
    setSessions((prev) =>
      prev.map((item) =>
        item.id === activeId
          ? { ...item, worktree: { path: result.path, branch: result.branch } }
          : item,
      ),
    );
    setNotice(`这个会话之后在 ${result.branch} 上运行，主工作区不会被改动`);
  };

  const handleDispatch = async (goal: string) => {
    if (!goal.trim() || taskBusy) return;
    setTaskBusy(true);
    setTaskPlanning(true);
    const result = await dispatchGoal(goal.trim(), autoApprove);
    setTaskBusy(false);
    if (!result?.ok) {
      setTaskPlanning(false);
      setNotice(`派发失败：${result?.error ?? "agentd 没有响应"}`);
      return;
    }
    if (result.tasks) setTasks(result.tasks);
    setTaskPlanning(Boolean(result.planning));
    setNotice(`已拆成 ${result.tasks?.length ?? 0} 个任务，正在按可用执行器派发。`);
  };

  const handleCancelTask = (id: string) => {
    void cancelTask(id).then((result) => {
      if (!result?.ok) setNotice(`取消失败：${result?.error ?? "agentd 没有响应"}`);
      else if (result.tasks) setTasks(result.tasks);
    });
  };

  const handleMergeTask = (id: string) => {
    setTaskBusy(true);
    void mergeTask(id)
      .then((result) => {
        if (!result?.ok) {
          setNotice(`合并失败：${result?.error ?? "agentd 没有响应"}`);
          return;
        }
        if (result.tasks) setTasks(result.tasks);
        setNotice("已合并回主干，对应工作树和临时分支都清理了。");
      })
      .finally(() => setTaskBusy(false));
  };

  const handleDiscardTask = (id: string) => {
    void discardTask(id).then((result) => {
      if (!result?.ok) {
        setNotice(`清理失败：${result?.error ?? "agentd 没有响应"}`);
        return;
      }
      if (result.tasks) setTasks(result.tasks);
      setNotice("工作树和临时分支都删掉了。");
    });
  };

  const handleClearTasks = () => {
    void clearFinishedTasks().then((result) => {
      if (result?.tasks) setTasks(result.tasks);
    });
  };

  const cancel = () => {
    const dispose = cancelRef.current.get(activeId);
    if (dispose) {
      dispose();
      cancelRef.current.delete(activeId);
    }
    setMessages((prev) => ({
      ...prev,
      [activeId]: [
        ...(prev[activeId] ?? []),
        {
          id: makeId(),
          role: "assistant",
          time: nowTime(),
          blocks: [{ kind: "text", text: "已停止这一轮执行。" }],
        },
      ],
    }));
    setPermissions([]);
    finishTurn(activeId);
  };

  const importHandoff = (ids: string[]) => {
    if (ids.length === 0) {
      setHandoff({ open: false, mode: handoff.mode });
      return;
    }
    setSessions((prev) =>
      prev.map((item) =>
        item.id === activeId
          ? { ...item, handoffs: Array.from(new Set([...(item.handoffs ?? []), ...ids])) }
          : item,
      ),
    );
    setHandoff({ open: false, mode: handoff.mode });
    setNotice(`已带入 ${ids.length} 份会话上下文，下一轮请求生效`);
  };

  const removeHandoff = (handoffId: string) => {
    const source = sessions.find((item) => item.id === handoffId);
    const usedElsewhere = sessions.some(
      (item) => item.id !== activeId && (item.handoffs ?? []).includes(handoffId),
    );
    setSessions((prev) => {
      const next = prev.map((item) =>
        item.id === activeId
          ? { ...item, handoffs: (item.handoffs ?? []).filter((id) => id !== handoffId) }
          : item,
      );
      // A transcript imported only for this handoff has nothing else to show.
      if (source?.hidden && !usedElsewhere) return next.filter((item) => item.id !== handoffId);
      return next;
    });
    if (source?.hidden && !usedElsewhere) {
      setMessages((prev) => {
        const next = { ...prev };
        delete next[handoffId];
        return next;
      });
    }
  };

  const switchAgent = (nextAgent: string, ids: string[]) => {
    const source = activeSession;
    const sourceAgent = agents.find((item) => item.id === source.agent);
    const meta = usableAgent(nextAgent);
    const copied = (messages[source.id] ?? []).map((message) => ({
      ...message,
      id: makeId(),
    }));
    const session: Session = {
      ...buildSession(meta),
      title: `接管 · ${source.title}`,
      preview: `从 ${sourceAgent?.name ?? source.agent} 接管，保留 ${copied.length} 条记录`,
      handoffs: ids,
      inheritedFrom: source.id,
    };
    const id = session.id;
    setSessions((prev) => [session, ...prev]);
    setMessages((prev) => ({ ...prev, [id]: copied }));
    setActiveId(id);
    setAgentId(meta.id);
    setModel(meta.defaultModel);
    setHandoff({ open: false, mode: handoff.mode });
    setNotice(`已把 ${copied.length} 条记录交给 ${meta.name}，可以继续提问了`);
  };

  useEffect(() => {
    if (pending[activeId]) return;
    let alive = true;
    // The pane and the composer footer need the worktree branch too, so it is a
    // dependency; switching sessions re-polls immediately either way.
    const cwd = activeSession.worktree?.path;
    const run = () => {
      void loadGitState(cwd).then((state) => {
        if (!alive || !state?.repo) return;
        setGit({ branch: state.branch ?? "", count: state.files.length });
      });
    };
    run();
    const timer = window.setInterval(run, 15000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [pending, activeId, activeSession.worktree?.path, activeSession.updatedAt]);

  // Bind once and read the latest handlers through a ref: re-registering the
  // listener on every state change was pure churn.
  const keyboardRef = useRef({ newSession, setCollapsed, setHandoff });
  keyboardRef.current = { newSession, setCollapsed, setHandoff };
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (!event.metaKey) return;
      const key = event.key.toLowerCase();
      if (key === "n") {
        event.preventDefault();
        keyboardRef.current.newSession();
      }
      if (key === "b") {
        event.preventDefault();
        keyboardRef.current.setCollapsed((value) => !value);
      }
      if (key === "k") {
        event.preventDefault();
        window.dispatchEvent(new Event("agentdeck:focus-search"));
      }
      if (key === "h" && event.shiftKey) {
        event.preventDefault();
        keyboardRef.current.setHandoff({ open: true, mode: "import" });
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);

  const openSettings = () => {
    setSettingsOpen(true);
    if (isTauri && providers.length === 0) {
      void loadSettings().then((settings) => {
        if (settings?.providers?.length) setProviders(settings.providers);
      });
    }
  };

  const persistSettings = (next: ProviderConfig[]) => {
    const clean = next.filter((item) => item.name.trim() && item.baseUrl.trim());
    setProviders(clean);
    setSettingsOpen(false);
    if (!isTauri) return;
    void saveSettings({ providers: clean }).then((saved) => {
      if (!saved) {
        setNotice("保存设置失败：agentd 没有确认写入 SQLite");
        return;
      }
      setProviders(saved.providers);
      setNotice(
        saved.providers.length
          ? `已保存 ${saved.providers.length} 个 API Key 供应商，侧栏已可新建会话`
          : "已清空 API Key 供应商",
      );
      refreshDetection();
    });
  };

  const discoverModels = (provider: ProviderConfig) => {
    setDiscoverBusy((prev) => ({ ...prev, [provider.id]: true }));
    void loadProviderModels(provider)
      .then((result) => {
        if (!result) {
          setNotice("拉取模型失败：agentd 没有响应");
          return;
        }
        if (result.error) {
          setNotice(`拉取模型失败：${result.error}`);
          return;
        }
        setDiscovered((prev) => ({ ...prev, [provider.id]: result.models }));
        setNotice(
          result.models.length
            ? `从 ${provider.name} 拉到 ${result.models.length} 个模型`
            : `${provider.name} 没有返回模型列表，可手动填写`,
        );
      })
      .finally(() => setDiscoverBusy((prev) => ({ ...prev, [provider.id]: false })));
  };

  return (
    <div className="app-canvas">
      <div className="app-bg" />
      <div className="aurora left-[-90px] top-[-130px] h-[420px] w-[420px] bg-[#5b6fd0]/40" />
      <div className="aurora right-[8%] top-[-160px] h-[400px] w-[400px] bg-[#9a5bd0]/30" />
      <div className="aurora bottom-[-220px] left-[38%] h-[460px] w-[460px] bg-[#2a7b96]/25" />
      <div className="noise" />

      <div className="relative flex h-full overflow-hidden">
        <Sidebar
          sessions={sessions}
          activeId={activeId}
          collapsed={collapsed}
          detection={detection}
          catalog={catalog}
          env={env}
          branch={git?.branch ?? null}
          onToggle={() => setCollapsed((value) => !value)}
          onSelect={selectSession}
          onNew={(id) => newSession(id)}
          onOpenHandoff={() => setHandoff({ open: true, mode: "import" })}
          historyCount={history.length}
          onOpenHistory={openHistory}
          onOpenSettings={openSettings}
          onRename={renameSession}
          onDelete={deleteSession}
        />

        <main className="flex min-w-0 flex-1 flex-col">
          <Titlebar
            session={activeSession}
            agentId={agentId}
            model={model}
            contextOpen={contextOpen}
            onModelChange={changeModel}
            onToggleContext={() => setContextOpen((value) => !value)}
            onOpenHandoff={() => setHandoff({ open: true, mode: "import" })}
            catalog={catalog}
          />

          {activeSession.inheritedFrom && (
            <div className="flex shrink-0 items-center gap-2 border-b border-[#b48cff]/15 bg-[#b48cff]/[0.06] px-5 py-1.5 text-[10px] text-[#d4c4ff]/80">
              <span className="h-1.5 w-1.5 rounded-full bg-[#b48cff]" />
              本会话由其他 Agent 接管，历史记录已复制
              {(activeSession.handoffs?.length ?? 0) > 0 &&
                `，另带入 ${activeSession.handoffs?.length} 份摘要`}
              <button
                type="button"
                onClick={() => setHandoff({ open: true, mode: "import" })}
                className="ml-auto text-[10px] text-[#b48cff] underline-offset-2 hover:underline"
              >
                再引入其他记录
              </button>
            </div>
          )}

          {sessions.length === 0 && (
            <div
              className={
                daemonDown
                  ? "mx-7 mt-1 flex items-center gap-2.5 rounded-[11px] border border-[#e8c48a]/25 bg-[#e8c48a]/[0.07] px-3 py-2"
                  : "mx-7 mt-1 flex items-center gap-2.5 rounded-[11px] border border-[#7fd4c1]/18 bg-[#7fd4c1]/[0.06] px-3 py-2"
              }
            >
              <span
                className={
                  daemonBusy
                    ? "h-1.5 w-1.5 animate-pulse rounded-full bg-[#e8c48a]"
                    : daemonDown
                      ? "h-1.5 w-1.5 rounded-full bg-[#e8c48a]"
                      : "h-1.5 w-1.5 rounded-full bg-[#7fd4c1]"
                }
              />
              <span
                className={
                  daemonDown
                    ? "text-[11px] leading-relaxed text-[#f0d6a6]"
                    : "text-[11px] leading-relaxed text-[#a8e6d8]/90"
                }
              >
                {daemonDown
                  ? "agentd 还没连上：本机执行器和历史记录暂时读不到。它会自动重试，也可以手动重试。"
                  : `本机检测到 ${Object.values(detection ?? {}).filter((a) => a.found).length} 个执行器。在左侧点执行器旁的 + 新建会话，直接发第一句话也行。`}
              </span>
              {daemonDown && (
                <button
                  type="button"
                  onClick={() => void retryDaemon()}
                  className="ml-auto shrink-0 rounded-[7px] bg-[#e8c48a] px-2.5 py-1 text-[10.5px] font-medium text-[#2a2113] transition hover:bg-[#f2d29c]"
                >
                  重试连接
                </button>
              )}
            </div>
          )}

          <ChatView
            messages={activeMessages}
            pending={busy}
            agentId={agentId}
            onOpenHandoff={() => setHandoff({ open: true, mode: "import" })}
            catalog={catalog}
          />

          {quotaBlocked && (
            <div className="mx-7 mb-2 flex items-center gap-3 rounded-[11px] border border-[#e8c48a]/25 bg-[#e8c48a]/[0.07] px-3 py-2">
              <span className="text-[11px] leading-relaxed text-[#f0d6a6]">
                当前执行器额度或速率受限。可以把这轮记录带到另一个 Agent 继续。
              </span>
              <button
                type="button"
                onClick={() => setHandoff({ open: true, mode: "switch" })}
                className="ml-auto shrink-0 rounded-[7px] bg-[#e8c48a] px-2.5 py-1 text-[10.5px] font-medium text-[#2a2113] transition hover:bg-[#f2d29c]"
              >
                带着记录切换
              </button>
            </div>
          )}

          <ApprovalCard requests={permissions} onAnswer={answerPermission} />

          {(activeSession.handoffs?.length ?? 0) > 0 && (
            <div className="mx-7 mb-2 flex items-center gap-2 text-[9.5px] text-white/30">
              <span className="h-1 w-1 rounded-full bg-[#7fd4c1]" />
              已带入 {activeSession.handoffs?.length} 份其他会话摘要，随每轮请求发送
              <button
                type="button"
                onClick={() => setHandoff({ open: true, mode: "import" })}
                className="text-white/45 underline-offset-2 hover:text-white/70 hover:underline"
              >
                管理
              </button>
            </div>
          )}

          <Composer
            agentId={agentId}
            model={model}
            busy={busy}
            branch={git?.branch ?? env?.branch ?? null}
            changedFiles={git?.count ?? null}
            contextChars={activeMessages.reduce(
              (sum, message) => sum + messageText(message).length,
              0,
            )}
            contextBudget={14000}
            worktreeBranch={activeSession.worktree?.branch ?? null}
            worktreeBusy={worktreeBusy}
            autoApprove={autoApprove}
            apiMode={catalog.find((item) => item.id === agentId)?.kind === "api"}
            catalog={catalog}
            onSend={send}
            onCancel={cancel}
            onOpenHandoff={() => setHandoff({ open: true, mode: "import" })}
            onToggleWorktree={() => void toggleWorktree()}
            onToggleAutoApprove={() => setAutoApprove((prev) => !prev)}
          />
        </main>

        <div className="hidden h-full xl:block">
          <ContextPanel
            open={contextOpen}
            onClose={() => setContextOpen(false)}
            session={activeSession}
            messages={activeMessages}
            sessions={sessions}
            onRemoveHandoff={removeHandoff}
            catalog={catalog}
            tasks={tasks}
            taskPlanning={taskPlanning}
            taskBusy={taskBusy}
            autoApprove={autoApprove}
            onDispatch={(goal) => void handleDispatch(goal)}
            onCancelTask={handleCancelTask}
            onMergeTask={handleMergeTask}
            onDiscardTask={handleDiscardTask}
            onClearTasks={handleClearTasks}
          />
        </div>
      </div>

      <SettingsDialog
        open={settingsOpen}
        providers={providers}
        discovered={discovered}
        busy={discoverBusy}
        onClose={() => setSettingsOpen(false)}
        onSave={persistSettings}
        onDiscover={discoverModels}
      />

      <HandoffDialog
        open={handoff.open}
        mode={handoff.mode}
        sessions={sessions}
        messages={messages}
        currentId={activeId}
        onClose={() => setHandoff({ open: false, mode: handoff.mode })}
        onImport={importHandoff}
        onSwitch={switchAgent}
        catalog={catalog}
      />

      <HistoryDialog
        open={historyOpen}
        sessions={history}
        loading={historyLoading}
        error={historyError}
        existing={sessions.map((item) => item.agent + "|" + item.title)}
        canHandoff={Boolean(activeId)}
        onClose={() => setHistoryOpen(false)}
        onImport={(ids, mode) => void handleHistoryImport(ids, mode)}
      />

      {notice && (
        <div className="pointer-events-none fixed bottom-5 left-1/2 z-[90] -translate-x-1/2 rounded-[10px] border border-white/[0.1] bg-[#12131c]/90 px-3.5 py-2 text-[11px] text-white/70 shadow-[0_18px_50px_rgba(0,0,0,0.5)] backdrop-blur">
          {notice}
        </div>
      )}

      {!isTauri && <TrafficLights />}
    </div>
  );
}

function TrafficLights() {
  return (
    <div className="pointer-events-none absolute left-[18px] top-[19px] z-50 flex gap-[8px]">
      <span className="h-[12px] w-[12px] rounded-full bg-[#ff5f57] shadow-[inset_0_0_0_0.5px_rgba(0,0,0,0.25)]" />
      <span className="h-[12px] w-[12px] rounded-full bg-[#febc2e] shadow-[inset_0_0_0_0.5px_rgba(0,0,0,0.25)]" />
      <span className="h-[12px] w-[12px] rounded-full bg-[#28c840] shadow-[inset_0_0_0_0.5px_rgba(0,0,0,0.25)]" />
    </div>
  );
}
