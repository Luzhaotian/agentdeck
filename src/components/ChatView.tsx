import {
  Check,
  ChevronRight,
  FileCode2,
  Loader2,
  Pencil,
  Search,
  Sparkles,
  Terminal,
  Wrench,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Agent, Block, Message, PlanItem, ToolStatus } from "../data";
import { cn } from "../lib/cn";
import { AgentBadge } from "./AgentBadge";

type Props = {
  messages: Message[];
  pending: boolean;
  agentId: string;
  onOpenHandoff: () => void;
  /** CLI executors plus API providers; used for badges. */
  catalog?: Agent[];
};

function todayLabel() {
  const now = new Date();
  const month = now.getMonth() + 1;
  const day = now.getDate();
  return `今天 · ${month} 月 ${day} 日`;
}

export function ChatView({ messages, pending, agentId, onOpenHandoff, catalog }: Props) {
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const node = scrollRef.current;
    if (!node) return;
    node.scrollTo({ top: node.scrollHeight, behavior: "smooth" });
  }, [messages, pending]);

  return (
    <div ref={scrollRef} className="relative flex-1 overflow-y-auto overflow-x-hidden">
      <div className="mx-auto flex w-full max-w-[780px] flex-col px-7 pb-10 pt-6">
        <div className="mb-5 flex items-center gap-3">
          <div className="h-px flex-1 bg-gradient-to-r from-transparent to-white/[0.07]" />
          <span className="text-[9.5px] font-medium uppercase tracking-[0.14em] text-white/22">
            {todayLabel()}
          </span>
          <div className="h-px flex-1 bg-gradient-to-l from-transparent to-white/[0.07]" />
        </div>

        {messages.length === 0 && !pending ? (
          <EmptyState agentId={agentId} onOpenHandoff={onOpenHandoff} catalog={catalog} />
        ) : (
          <div className="space-y-6">
            {messages.map((message) => (
              <MessageRow key={message.id} message={message} agentId={agentId} catalog={catalog} />
            ))}
            {pending && <PendingRow agentId={agentId} catalog={catalog} />}
          </div>
        )}
      </div>
    </div>
  );
}

function MessageRow({
  message,
  agentId,
  catalog,
}: {
  message: Message;
  agentId: string;
  catalog?: Agent[];
}) {
  if (message.role === "user") {
    return (
      <div className="message-in flex justify-end">
        <div className="max-w-[86%]">
          <div className="rounded-[16px] rounded-br-[6px] border border-white/[0.09] bg-white/[0.075] px-4 py-2.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.07)]">
            <p className="prose-chat whitespace-pre-wrap text-[13px] leading-[1.62] text-white/88">
              {message.blocks.map((block) => (block.kind === "text" ? block.text : "")).join("")}
            </p>
          </div>
          <div className="mt-1 pr-1 text-right text-[9.5px] text-white/22">{message.time}</div>
        </div>
      </div>
    );
  }

  return (
    <div className="message-in flex gap-3">
      <div className="pt-0.5">
        <AgentBadge agentId={agentId} size={24} className="rounded-[7px]" catalog={catalog} />
      </div>
      <div className="min-w-0 flex-1">
        <div className="mb-1.5 flex items-center gap-2">
          <span className="text-[11.5px] font-medium text-white/62">Agent</span>
          <span className="text-[9.5px] text-white/22">{message.time}</span>
        </div>
        <div className="space-y-3">
          {message.blocks.map((block, index) => (
            <BlockView key={index} block={block} />
          ))}
        </div>
      </div>
    </div>
  );
}

function BlockView({ block }: { block: Block }) {
  if (block.kind === "text") {
    return (
      <p className="prose-chat whitespace-pre-wrap text-[13px] leading-[1.66] text-white/76">
        {block.text}
      </p>
    );
  }
  if (block.kind === "plan") return <PlanCard items={block.items} />;
  if (block.kind === "tool") return <ToolCard block={block} />;
  return <DiffCard block={block} />;
}

function PlanCard({ items }: { items: PlanItem[] }) {
  const done = items.filter((item) => item.state === "done").length;
  return (
    <div className="glass-card overflow-hidden rounded-[12px]">
      <div className="flex items-center gap-2 border-b border-white/[0.055] px-3 py-2">
        <Sparkles size={12} className="text-[#b48cff]" />
        <span className="text-[10.5px] font-medium uppercase tracking-[0.1em] text-white/45">
          执行计划
        </span>
        <span className="ml-auto text-[9.5px] text-white/25">
          {done} / {items.length}
        </span>
      </div>
      <div className="space-y-[5px] px-3 py-2.5">
        {items.map((item) => (
          <div key={item.text} className="flex items-start gap-2">
            {item.state === "done" ? (
              <span className="mt-[2px] flex h-[14px] w-[14px] shrink-0 items-center justify-center rounded-full bg-[#7fd4c1]/15 text-[#7fd4c1]">
                <Check size={9} strokeWidth={3} />
              </span>
            ) : item.state === "active" ? (
              <span className="mt-[1px] flex h-[15px] w-[15px] shrink-0 items-center justify-center text-[#9db4ff]">
                <Loader2 size={11} className="animate-spin" />
              </span>
            ) : (
              <span className="mt-[3px] ml-[3px] h-[8px] w-[8px] shrink-0 rounded-full border border-white/20" />
            )}
            <span
              className={cn(
                "text-[11.5px] leading-[1.5]",
                item.state === "done"
                  ? "text-white/35 line-through decoration-white/15"
                  : item.state === "active"
                    ? "text-white/82"
                    : "text-white/38",
              )}
            >
              {item.text}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

function toolIcon(name: string) {
  switch (name.toLowerCase()) {
    case "read":
      return <FileCode2 size={12} />;
    case "grep":
      return <Search size={12} />;
    case "edit":
      return <Pencil size={12} />;
    case "bash":
      return <Terminal size={12} />;
    default:
      return <Wrench size={12} />;
  }
}

function StatusIcon({ status }: { status: ToolStatus }) {
  if (status === "running") return <Loader2 size={11} className="animate-spin text-[#9db4ff]" />;
  if (status === "error") return <span className="text-[10px] text-[#f2a0a0]">!</span>;
  return <Check size={11} className="text-[#7fd4c1]" />;
}

function ToolCard({ block }: { block: Extract<Block, { kind: "tool" }> }) {
  const [open, setOpen] = useState(block.status === "running");
  return (
    <div className="overflow-hidden rounded-[10px] border border-white/[0.07] bg-black/15">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="flex w-full items-center gap-2 px-2.5 py-[7px] text-left transition hover:bg-white/[0.025]"
      >
        <span className="flex h-[19px] w-[19px] shrink-0 items-center justify-center rounded-[5px] bg-white/[0.06] text-white/40">
          {toolIcon(block.name)}
        </span>
        <span className="text-[10.5px] font-medium text-white/55">{block.name}</span>
        <span className="min-w-0 flex-1 truncate font-mono text-[10.5px] text-white/42">
          {block.target}
        </span>
        {block.meta && <span className="shrink-0 text-[9px] text-white/22">{block.meta}</span>}
        <StatusIcon status={block.status} />
        <ChevronRight
          size={11}
          className={cn("shrink-0 text-white/22 transition", open && "rotate-90")}
        />
      </button>
      {open && block.detail && (
        <pre className="max-h-[180px] overflow-auto border-t border-white/[0.055] bg-black/25 px-3 py-2 font-mono text-[10.5px] leading-[1.6] text-white/45">
          {block.detail}
        </pre>
      )}
    </div>
  );
}

function DiffCard({ block }: { block: Extract<Block, { kind: "diff" }> }) {
  return (
    <div className="overflow-hidden rounded-[11px] border border-white/[0.075] bg-black/20">
      <div className="flex items-center gap-2 border-b border-white/[0.055] px-3 py-2">
        <FileCode2 size={12} className="text-white/35" />
        <span className="min-w-0 flex-1 truncate font-mono text-[10.5px] text-white/55">
          {block.file}
        </span>
        <span className="text-[9.5px] font-medium text-[#7fd4c1]">+{block.additions}</span>
        <span className="text-[9.5px] font-medium text-[#f2a0a0]">−{block.deletions}</span>
      </div>
      <div className="max-h-[260px] overflow-auto py-1">
        {block.lines.map((line, index) => (
          <div
            key={index}
            className={cn(
              "flex min-h-[19px] items-start font-mono text-[10.5px] leading-[1.55]",
              line.type === "add" && "bg-[#7fd4c1]/[0.055]",
              line.type === "del" && "bg-[#f2a0a0]/[0.055]",
            )}
          >
            <span className="w-5 shrink-0 select-none text-center text-[9px] text-white/15">
              {line.type === "add" ? "+" : line.type === "del" ? "−" : ""}
            </span>
            <pre
              className={cn(
                "min-w-0 flex-1 whitespace-pre-wrap break-all pr-3",
                line.type === "add"
                  ? "text-[#a8e3cf]"
                  : line.type === "del"
                    ? "text-[#f0b4b4]"
                    : "text-white/35",
              )}
            >
              {line.text || " "}
            </pre>
          </div>
        ))}
      </div>
    </div>
  );
}

function PendingRow({ agentId, catalog }: { agentId: string; catalog?: Agent[] }) {
  return (
    <div className="message-in flex gap-3">
      <div className="pt-0.5">
        <AgentBadge agentId={agentId} size={24} className="rounded-[7px]" catalog={catalog} />
      </div>
      <div className="flex h-7 items-center gap-1.5 text-white/35">
        <span className="pulse-dot h-[5px] w-[5px] rounded-full bg-white/60" />
        <span className="pulse-dot h-[5px] w-[5px] rounded-full bg-white/60 [animation-delay:120ms]" />
        <span className="pulse-dot h-[5px] w-[5px] rounded-full bg-white/60 [animation-delay:240ms]" />
        <span className="ml-1 text-[10.5px]">正在思考…</span>
      </div>
    </div>
  );
}

function EmptyState({
  agentId,
  onOpenHandoff,
  catalog,
}: {
  agentId: string;
  onOpenHandoff: () => void;
  catalog?: Agent[];
}) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center pb-16 pt-24 text-center">
      <div className="relative mb-5">
        <div className="absolute inset-0 rounded-[22px] bg-[#8fa8ff]/25 blur-2xl" />
        <div className="relative flex h-[54px] w-[54px] items-center justify-center rounded-[16px] border border-white/[0.12] bg-white/[0.06] shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]">
          <AgentBadge agentId={agentId} size={30} className="rounded-[9px]" catalog={catalog} />
        </div>
      </div>
      <h2 className="text-[17px] font-semibold tracking-[-0.02em] text-white/88">从一个目标开始</h2>
      <p className="mt-1.5 max-w-[340px] text-[12px] leading-relaxed text-white/35">
        描述你要完成的任务，AgentDeck 会把它交给选定的执行器，并在切换时保留上下文。
      </p>
      <button
        type="button"
        onClick={onOpenHandoff}
        className="mt-5 flex items-center gap-1.5 rounded-[9px] border border-[#b48cff]/25 bg-[#b48cff]/[0.08] px-3 py-1.5 text-[11px] text-[#d4c4ff] transition hover:border-[#b48cff]/45 hover:bg-[#b48cff]/[0.14]"
      >
        <Sparkles size={12} />
        从其他 Agent 引入记录，或接管一个旧会话
      </button>
      <div className="mt-4 grid w-full max-w-[460px] grid-cols-3 gap-2">
        {[
          ["重构", "抽 hook、拆模块"],
          ["修复", "定位并补测试"],
          ["迁移", "升级依赖与配置"],
        ].map(([title, desc]) => (
          <div
            key={title}
            className="glass-card rounded-[11px] px-3 py-2.5 text-left transition hover:bg-white/[0.07]"
          >
            <div className="text-[11px] font-medium text-white/65">{title}</div>
            <div className="mt-0.5 text-[9.5px] text-white/28">{desc}</div>
          </div>
        ))}
      </div>
    </div>
  );
}
