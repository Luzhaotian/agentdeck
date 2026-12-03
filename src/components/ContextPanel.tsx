import {
  Check,
  FileCode2,
  GitBranch,
  ListChecks,
  Loader2,
  Sparkles,
  Waypoints,
  X,
} from "lucide-react";
import { useMemo, useState } from "react";
import type { Block, Message, Session } from "../data";
import { agents } from "../data";
import { messageText } from "../lib/context";
import { cn } from "../lib/cn";
import { AgentBadge } from "./AgentBadge";

type Tab = "context" | "changes" | "plan";

const tabs: { id: Tab; label: string }[] = [
  { id: "context", label: "上下文" },
  { id: "changes", label: "变更" },
  { id: "plan", label: "计划" },
];

type Props = {
  open: boolean;
  onClose: () => void;
  session: Session;
  messages: Message[];
  sessions: Session[];
  onRemoveHandoff: (id: string) => void;
};

export function ContextPanel({
  open,
  onClose,
  session,
  messages,
  sessions,
  onRemoveHandoff,
}: Props) {
  const [tab, setTab] = useState<Tab>("context");
  if (!open) return null;

  return (
    <aside className="relative z-20 flex h-full w-[292px] shrink-0 flex-col border-l border-white/[0.055] sidebar-glass">
      <div className="flex h-[52px] shrink-0 items-center gap-1 border-b border-white/[0.045] px-2">
        {tabs.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            className={cn(
              "rounded-[7px] px-2.5 py-1 text-[10.5px] font-medium transition",
              tab === item.id
                ? "bg-white/[0.08] text-white/80"
                : "text-white/32 hover:bg-white/[0.045] hover:text-white/60",
            )}
          >
            {item.label}
          </button>
        ))}
        <button
          type="button"
          onClick={onClose}
          className="ml-auto flex h-6 w-6 items-center justify-center rounded-md text-white/25 transition hover:bg-white/[0.06] hover:text-white/60"
        >
          <X size={13} />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-3">
        {tab === "context" && (
          <ContextTab
            session={session}
            messages={messages}
            sessions={sessions}
            onRemoveHandoff={onRemoveHandoff}
          />
        )}
        {tab === "changes" && <ChangesTab messages={messages} />}
        {tab === "plan" && <PlanTab messages={messages} />}
      </div>
    </aside>
  );
}

function ContextTab({
  session,
  messages,
  sessions,
  onRemoveHandoff,
}: {
  session: Session;
  messages: Message[];
  sessions: Session[];
  onRemoveHandoff: (id: string) => void;
}) {
  const agent = agents.find((item) => item.id === session.agent);
  const chars = messages.reduce((sum, message) => sum + messageText(message).length, 0);
  const percent = Math.min(100, Math.round((chars / 14000) * 100));
  const handoffs = session.handoffs ?? [];

  return (
    <div className="space-y-3">
      <div className="glass-card rounded-[11px] p-2.5">
        <div className="flex items-center gap-1.5 text-[10px] text-white/38">
          <GitBranch size={11} className="text-[#9db4ff]" />
          会话
        </div>
        <div className="mt-1.5 flex items-center gap-1.5">
          <AgentBadge agentId={session.agent} size={15} />
          <span className="truncate text-[11px] text-white/70">{session.model}</span>
        </div>
        <div className="mt-1 text-[9.5px] text-white/28">{agent?.name}</div>
        <div className="mt-2.5 flex items-center justify-between text-[9px] text-white/25">
          <span>本轮上下文预算</span>
          <span className="text-white/45">
            {chars.toLocaleString()} / 14,000 字符
          </span>
        </div>
        <div className="mt-1.5 h-[3px] overflow-hidden rounded-full bg-white/[0.07]">
          <div
            className="h-full rounded-full bg-[#9db4ff]"
            style={{ width: percent + "%" }}
          />
        </div>
        <div className="mt-1.5 text-[9px] text-white/20">
          {messages.length} 条消息 · 每轮自动携带
        </div>
      </div>

      <div className="flex items-center justify-between px-1 text-[9.5px] uppercase tracking-[0.12em] text-white/25">
        <span>交接记录</span>
        <span>{handoffs.length}</span>
      </div>
      {handoffs.length === 0 ? (
        <div className="rounded-[9px] border border-white/[0.06] bg-white/[0.02] px-2.5 py-2 text-[9.5px] leading-relaxed text-white/25">
          还没有引入其他 Agent 的上下文。点右上角「交接」或侧栏入口添加。
        </div>
      ) : (
        <div className="space-y-1.5">
          {handoffs.map((id) => (
            <div
              key={id}
              className="flex items-center gap-1.5 rounded-[8px] border border-[#b48cff]/15 bg-[#b48cff]/[0.05] px-2 py-1.5"
            >
              <Waypoints size={11} className="shrink-0 text-[#c4a7ff]" />
              <span className="min-w-0 flex-1 truncate text-[10px] text-white/55">
                {sessions.find((item) => item.id === id)?.title ?? id}
              </span>
              <button
                type="button"
                onClick={() => onRemoveHandoff(id)}
                title="移除"
                className="text-white/20 transition hover:text-white/60"
              >
                <X size={11} />
              </button>
            </div>
          ))}
        </div>
      )}

      <div className="mt-4 px-1 text-[9.5px] uppercase tracking-[0.12em] text-white/25">
        本轮请求
      </div>
      <div className="rounded-[9px] border border-white/[0.055] bg-black/15 px-2.5 py-2 font-mono text-[9px] leading-[1.7] text-white/30">
        prompt = 会话记录 + 交接摘要 + 当前输入
      </div>
    </div>
  );
}

function ChangesTab({ messages }: { messages: Message[] }) {
  const diffs = useMemo(
    () =>
      messages.flatMap((message) =>
        message.blocks.filter((block): block is Extract<Block, { kind: "diff" }> => block.kind === "diff"),
      ),
    [messages],
  );
  const tools = useMemo(
    () =>
      messages.flatMap((message) =>
        message.blocks.filter((block): block is Extract<Block, { kind: "tool" }> => block.kind === "tool"),
      ),
    [messages],
  );

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between px-1 text-[9.5px] text-white/30">
        <span>结构化变更</span>
        <span>{diffs.length} files</span>
      </div>
      {diffs.length === 0 && (
        <div className="rounded-[9px] border border-white/[0.06] bg-white/[0.02] px-2.5 py-2 text-[9.5px] leading-relaxed text-white/25">
          本轮还没有结构化 diff 卡片。执行器的改动目前以文本流返回，diff 卡片需要 CLI 提供 patch 事件后接入。
        </div>
      )}
      {diffs.map((diff, index) => (
        <div key={diff.file + index} className="glass-card rounded-[9px] px-2 py-[7px]">
          <div className="flex items-center gap-1.5">
            <FileCode2 size={11} className="shrink-0 text-white/28" />
            <span className="min-w-0 flex-1 truncate font-mono text-[10px] text-white/55">
              {diff.file}
            </span>
            <span className="text-[9px] text-[#7fd4c1]">+{diff.additions}</span>
            <span className="text-[9px] text-[#f2a0a0]">−{diff.deletions}</span>
          </div>
        </div>
      ))}

      <div className="mt-3 flex items-center justify-between px-1 text-[9.5px] text-white/30">
        <span>工具调用</span>
        <span>{tools.length}</span>
      </div>
      {tools.length === 0 ? (
        <div className="px-1 text-[9.5px] text-white/20">暂无</div>
      ) : (
        tools.slice(-8).map((tool, index) => (
          <div key={index} className="flex items-center gap-1.5 px-1 py-[3px] text-[9.5px] text-white/35">
            <span className="w-[52px] shrink-0 text-white/25">{tool.name}</span>
            <span className="min-w-0 flex-1 truncate font-mono">{tool.target}</span>
          </div>
        ))
      )}
    </div>
  );
}

function PlanTab({ messages }: { messages: Message[] }) {
  const plan = useMemo(() => {
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const block = messages[index].blocks.find((item) => item.kind === "plan");
      if (block && block.kind === "plan") return block;
    }
    return null;
  }, [messages]);

  if (!plan) {
    return (
      <div className="space-y-2">
        <div className="flex items-center gap-1.5 px-1 text-[10px] text-white/40">
          <Sparkles size={12} className="text-[#b48cff]" />
          执行计划
        </div>
        <div className="rounded-[9px] border border-white/[0.06] bg-white/[0.02] px-2.5 py-2 text-[9.5px] leading-relaxed text-white/25">
          执行器还没有返回结构化计划。接入 ACP 的 plan 事件后，这里会实时显示步骤状态。
        </div>
      </div>
    );
  }

  const items = plan.items;
  const done = items.filter((item) => item.state === "done").length;
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-1.5 px-1 text-[10px] text-white/40">
        <ListChecks size={12} className="text-[#b48cff]" />
        最近一轮计划
        <span className="ml-auto text-[9px] text-white/25">
          {done} / {items.length}
        </span>
      </div>
      {items.map((item) => (
        <div key={item.text} className="flex items-start gap-2 px-1 py-[5px]">
          {item.state === "done" ? (
            <span className="mt-[2px] flex h-[14px] w-[14px] shrink-0 items-center justify-center rounded-full bg-[#7fd4c1]/15 text-[#7fd4c1]">
              <Check size={9} strokeWidth={3} />
            </span>
          ) : item.state === "active" ? (
            <Loader2 size={14} className="mt-[1px] shrink-0 animate-spin text-[#9db4ff]" />
          ) : (
            <span className="mt-[4px] ml-[3px] h-[7px] w-[7px] shrink-0 rounded-full border border-white/20" />
          )}
          <span
            className={cn(
              "text-[10.5px] leading-[1.5]",
              item.state === "done"
                ? "text-white/32 line-through"
                : item.state === "active"
                  ? "text-white/78"
                  : "text-white/36",
            )}
          >
            {item.text}
          </span>
        </div>
      ))}
    </div>
  );
}