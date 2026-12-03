import { useEffect, useMemo, useState } from "react";
import { ChatView } from "./components/ChatView";
import { Composer } from "./components/Composer";
import { ContextPanel } from "./components/ContextPanel";
import { Sidebar } from "./components/Sidebar";
import { Titlebar } from "./components/Titlebar";
import type { Message, Session } from "./data";
import { seedMessages, seedSessions } from "./data";
import { promptDaemon } from "./lib/daemon";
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

export default function App() {
  const [sessions, setSessions] = useState<Session[]>(seedSessions);
  const [activeId, setActiveId] = useState("s1");
  const [messages, setMessages] = useState<Record<string, Message[]>>(seedMessages);
  const [pending, setPending] = useState<Record<string, boolean>>({});
  const [collapsed, setCollapsed] = useState(false);
  const [contextOpen, setContextOpen] = useState(true);
  const [agentId, setAgentId] = useState("claude");
  const [model, setModel] = useState("Claude Sonnet 4.5");

  const activeSession = useMemo(
    () => sessions.find((item) => item.id === activeId) ?? sessions[0],
    [sessions, activeId],
  );
  const activeMessages = messages[activeId] ?? [];
  const busy = pending[activeId] ?? false;

  const selectSession = (id: string) => {
    setActiveId(id);
    const target = sessions.find((item) => item.id === id);
    if (target) {
      setAgentId(target.agent);
      setModel(target.model);
    }
  };

  const newSession = () => {
    const id = "s" + Date.now();
    const session: Session = {
      id,
      title: "未命名会话",
      preview: "选择一个执行器开始",
      agent: agentId,
      model,
      time: "刚刚",
      group: "今天",
      state: "idle",
    };
    setSessions((prev) => [session, ...prev]);
    setMessages((prev) => ({ ...prev, [id]: [] }));
    setActiveId(id);
  };

  const changeModel = (nextAgent: string, nextModel: string) => {
    setAgentId(nextAgent);
    setModel(nextModel);
    setSessions((prev) =>
      prev.map((item) =>
        item.id === activeId ? { ...item, agent: nextAgent, model: nextModel } : item,
      ),
    );
  };

  const finishTurn = (targetId: string) => {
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
    }, 1300);
  };

  const send = (text: string) => {
    if (busy) return;
    const targetId = activeId;
    const userMessage: Message = {
      id: makeId(),
      role: "user",
      time: nowTime(),
      blocks: [{ kind: "text", text }],
    };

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
              state: "running",
              preview: text.slice(0, 46),
              time: "刚刚",
            }
          : item,
      ),
    );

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

    promptDaemon(text, {
      onChunk: (chunk) => updateAssistant((current) => current + chunk),
      onDone: () => finishTurn(targetId),
      onError: (message) => {
        updateAssistant((current) =>
          (current ? current + "\n\n" : "") + "⚠️ " + message,
        );
        finishTurn(targetId);
      },
    }, { agent: agentId }).catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      updateAssistant((current) =>
        (current ? current + "\n\n" : "") + "⚠️ " + message,
      );
      finishTurn(targetId);
    });
  };

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (!event.metaKey) return;
      const key = event.key.toLowerCase();
      if (key === "n") {
        event.preventDefault();
        newSession();
      }
      if (key === "b") {
        event.preventDefault();
        setCollapsed((value) => !value);
      }
      if (key === "k") {
        event.preventDefault();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  });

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
          onToggle={() => setCollapsed((value) => !value)}
          onSelect={selectSession}
          onNew={newSession}
        />

        <main className="flex min-w-0 flex-1 flex-col">
          <Titlebar
            session={activeSession}
            agentId={agentId}
            model={model}
            contextOpen={contextOpen}
            onModelChange={changeModel}
            onToggleContext={() => setContextOpen((value) => !value)}
          />
          <ChatView messages={activeMessages} pending={busy} agentId={agentId} />
          <Composer agentId={agentId} model={model} busy={busy} onSend={send} />
        </main>

        <div className="hidden h-full xl:block">
          <ContextPanel open={contextOpen} onClose={() => setContextOpen(false)} />
        </div>
      </div>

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
