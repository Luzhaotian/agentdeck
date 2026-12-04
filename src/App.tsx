import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChatView } from "./components/ChatView";
import { ApprovalCard } from "./components/ApprovalCard";
import { Composer } from "./components/Composer";
import { ContextPanel } from "./components/ContextPanel";
import { HandoffDialog, type HandoffMode } from "./components/HandoffDialog";
import { Sidebar } from "./components/Sidebar";
import { Titlebar } from "./components/Titlebar";
import type { Agent, Message, Session } from "./data";
import { agents } from "./data";
import { buildPrompt, isQuotaError, messageText } from "./lib/context";
import type { DetectedAgent, EnvInfo, PermissionRequest } from "./lib/daemon";
import {
  createWorktree,
  loadAgents,
  loadAppState,
  loadGitState,
  promptDaemon,
  removeWorktree,
  replyPermission,
  saveAppState,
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
  const [git, setGit] = useState<{ branch: string; count: number } | null>(null);
  const [worktreeBusy, setWorktreeBusy] = useState(false);
  // Opt-in per app run: a fresh launch is always back to "edits only", because
  // auto-approving Bash is the one switch that lets an agent run arbitrary
  // commands, so it should not be sticky without the user seeing it.
  const [autoApprove, setAutoApprove] = useState(false);
  // ACP agents stop mid-turn for permission; the turn is parked until answered.
  const [permissions, setPermissions] = useState<PermissionRequest[]>([]);

  const cancelRef = useRef<Map<string, () => void>>(new Map());
  const savedRef = useRef<string>("");

  const activeSession = useMemo(
    () => sessions.find((item) => item.id === activeId) ?? sessions[0] ?? fallbackSession,
    [sessions, activeId],
  );
  const activeMessages = messages[activeId] ?? [];
  const busy = pending[activeId] ?? false;
  const quotaBlocked = quota[activeId] ?? false;

  const refreshDetection = useCallback(() => {
    if (!isTauri) return;
    void loadAgents().then((result) => {
      if (!result) return;
      const map: Record<string, DetectedAgent> = {};
      for (const agent of result.agents) map[agent.id] = agent;
      setDetection(map);
      if (result.env) setEnv(result.env);
    });
  }, []);

  useEffect(() => {
    refreshDetection();
    const timer = window.setInterval(refreshDetection, 60000);
    return () => window.clearInterval(timer);
  }, [refreshDetection]);

  /* ---------------------------------------------------------------- hydrate */
  useEffect(() => {
    if (!isTauri) return;
    let cancelled = false;
    void loadAppState().then((snapshot) => {
      if (cancelled) return;
      if (snapshot) {
        // Older builds shipped s1..s6 as demo sessions; they were never real
        // CLI runs, so drop them (and their transcripts) on load.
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
      setHydrated(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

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
      const found = agents.find((item) => item.id === id);
      if (found) return found;
    }
    return (
      agents.find((item) => detection?.[item.id]?.wired) ??
      agents.find((item) => detection?.[item.id]?.found) ??
      agents[0]
    );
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

    const meta = agents.find((item) => item.id === targetSession.agent);
    const cliModel = meta?.cliModels?.[targetSession.model];
    const prompt = buildPrompt(text, {
      messages: history,
      allMessages: messages,
      sessions,
      handoffs: targetSession.handoffs ?? [],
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
        setNotice(`移除工作树失败：${result && "error" in result ? result.error : "agentd 没有响应"}`);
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
      setNotice(`创建隔离工作树失败：${result && "error" in result ? result.error : "agentd 没有响应"}`);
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
    setSessions((prev) =>
      prev.map((item) =>
        item.id === activeId
          ? { ...item, handoffs: (item.handoffs ?? []).filter((id) => id !== handoffId) }
          : item,
      ),
    );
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
          env={env}
          branch={git?.branch ?? null}
          onToggle={() => setCollapsed((value) => !value)}
          onSelect={selectSession}
          onNew={(id) => newSession(id)}
          onOpenHandoff={() => setHandoff({ open: true, mode: "import" })}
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
            <div className="mx-7 mt-1 flex items-center gap-2.5 rounded-[11px] border border-[#7fd4c1]/18 bg-[#7fd4c1]/[0.06] px-3 py-2">
              <span className="h-1.5 w-1.5 rounded-full bg-[#7fd4c1]" />
              <span className="text-[11px] leading-relaxed text-[#a8e6d8]/90">
                本机检测到 {Object.values(detection ?? {}).filter((a) => a.found).length} 个执行器。
                在左侧点执行器旁的 + 新建会话，直接发第一句话也行。
              </span>
            </div>
          )}

          <ChatView
            messages={activeMessages}
            pending={busy}
            agentId={agentId}
            onOpenHandoff={() => setHandoff({ open: true, mode: "import" })}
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
            contextChars={activeMessages.reduce((sum, message) => sum + messageText(message).length, 0)}
            contextBudget={14000}
            worktreeBranch={activeSession.worktree?.branch ?? null}
            worktreeBusy={worktreeBusy}
            autoApprove={autoApprove}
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
          />
        </div>
      </div>

      <HandoffDialog
        open={handoff.open}
        mode={handoff.mode}
        sessions={sessions}
        messages={messages}
        currentId={activeId}
        onClose={() => setHandoff({ open: false, mode: handoff.mode })}
        onImport={importHandoff}
        onSwitch={switchAgent}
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