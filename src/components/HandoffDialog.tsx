import { ArrowRight, Check, FileText, Sparkles, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { Message, Session } from "../data";
import { agents } from "../data";
import type { Agent } from "../data";
import { cn } from "../lib/cn";
import { AgentBadge } from "./AgentBadge";

export type HandoffMode = "import" | "switch";

type Props = {
  open: boolean;
  mode: HandoffMode;
  sessions: Session[];
  messages: Record<string, Message[]>;
  currentId: string;
  onClose: () => void;
  onImport: (ids: string[]) => void;
  onSwitch: (agentId: string, ids: string[]) => void;
  /** CLI executors plus API providers; filters which targets can take over. */
  catalog?: Agent[];
};

function textOf(messages: Message[] | undefined) {
  return (messages ?? [])
    .flatMap((message) => message.blocks.map((block) => (block.kind === "text" ? block.text : "")))
    .join("\n")
    .trim();
}

export function HandoffDialog({
  open,
  mode,
  sessions,
  messages,
  currentId,
  onClose,
  onImport,
  onSwitch,
  catalog = agents,
}: Props) {
  const [selected, setSelected] = useState<string[]>([]);
  const [target, setTarget] = useState("claude");

  const candidates = useMemo(
    () => sessions.filter((session) => session.id !== currentId),
    [sessions, currentId],
  );

  useEffect(() => {
    if (!open) return;
    setSelected([]);
    const current = sessions.find((session) => session.id === currentId);
    const fallback =
      catalog.find((agent) => agent.id !== current?.agent) ?? catalog[0] ?? agents[0];
    setTarget(fallback.id);
  }, [open, sessions, currentId]);

  useEffect(() => {
    if (!open) return;
    const handler = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [open, onClose]);

  if (!open) return null;

  const toggle = (id: string) =>
    setSelected((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]));

  const totalChars = selected.reduce((sum, id) => sum + textOf(messages[id]).length, 0);

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center p-6">
      <button
        type="button"
        aria-label="关闭"
        onClick={onClose}
        className="absolute inset-0 cursor-default bg-black/55 backdrop-blur-[6px]"
      />
      <div className="glass relative flex max-h-[78vh] w-full max-w-[620px] flex-col overflow-hidden rounded-[20px] shadow-[0_32px_90px_rgba(0,0,0,0.55)]">
        <div className="flex items-start gap-3 border-b border-white/[0.07] px-5 py-4">
          <div className="mt-0.5 flex h-8 w-8 items-center justify-center rounded-[9px] bg-[#b48cff]/12 text-[#c4a7ff]">
            <Sparkles size={15} />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-[13.5px] font-semibold text-white/90">
              {mode === "switch" ? "带着记录换一个 Agent" : "引入其他 Agent 的上下文"}
            </div>
            <p className="mt-0.5 text-[10.5px] leading-relaxed text-white/35">
              勾选会话后，会把对话记录压缩成一份交接摘要，随下一次请求一起交给执行器。
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-7 w-7 items-center justify-center rounded-md text-white/30 transition hover:bg-white/[0.07] hover:text-white/70"
          >
            <X size={14} />
          </button>
        </div>

        {mode === "switch" && (
          <div className="border-b border-white/[0.06] px-5 py-3">
            <div className="text-[9.5px] uppercase tracking-[0.12em] text-white/28">
              接管的执行器
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {catalog
                .filter((agent) => agent.id !== sessions.find((s) => s.id === currentId)?.agent)
                .map((agent) => (
                  <button
                    key={agent.id}
                    type="button"
                    onClick={() => setTarget(agent.id)}
                    className={cn(
                      "flex items-center gap-1.5 rounded-[8px] border px-2 py-1.5 text-[11px] transition",
                      target === agent.id
                        ? "border-[#8fa8ff]/45 bg-[#8fa8ff]/12 text-white/90"
                        : "border-white/[0.07] bg-white/[0.03] text-white/45 hover:bg-white/[0.06]",
                    )}
                  >
                    <AgentBadge agentId={agent.id} size={15} catalog={catalog} />
                    {agent.name}
                  </button>
                ))}
            </div>
            <p className="mt-2 text-[9.5px] text-white/25">
              当前会话的记录会完整复制过去，另选的会话以摘要形式附带。
            </p>
          </div>
        )}

        <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
          {candidates.length === 0 && (
            <div className="py-10 text-center text-[11px] text-white/30">
              还没有其他会话可以引入
            </div>
          )}
          <div className="space-y-2">
            {candidates.map((session) => {
              const on = selected.includes(session.id);
              const chars = textOf(messages[session.id]).length;
              return (
                <button
                  key={session.id}
                  type="button"
                  onClick={() => toggle(session.id)}
                  className={cn(
                    "flex w-full items-start gap-2.5 rounded-[11px] border px-3 py-2.5 text-left transition",
                    on
                      ? "border-[#8fa8ff]/35 bg-[#8fa8ff]/[0.08]"
                      : "border-white/[0.055] bg-white/[0.025] hover:bg-white/[0.045]",
                  )}
                >
                  <span
                    className={cn(
                      "mt-[2px] flex h-[15px] w-[15px] shrink-0 items-center justify-center rounded-[4px] border",
                      on
                        ? "border-[#8fa8ff] bg-[#8fa8ff] text-[#101322]"
                        : "border-white/20 text-transparent",
                    )}
                  >
                    <Check size={10} strokeWidth={3.2} />
                  </span>
                  <AgentBadge
                    agentId={session.agent}
                    size={18}
                    className="mt-[1px]"
                    catalog={catalog}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5">
                      <span className="truncate text-[11.5px] font-medium text-white/80">
                        {session.title}
                      </span>
                      <span className="shrink-0 text-[9px] text-white/25">{session.time}</span>
                    </span>
                    <span className="mt-0.5 block truncate text-[10px] text-white/32">
                      {session.preview}
                    </span>
                    <span className="mt-1 flex items-center gap-2 text-[9px] text-white/22">
                      <FileText size={9} />
                      {messages[session.id]?.length ?? 0} 条消息
                      {chars > 0 && <span>· 约 {Math.ceil(chars / 2)} 字</span>}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex items-center gap-2 border-t border-white/[0.07] px-5 py-3.5">
          <span className="text-[9.5px] text-white/28">
            {selected.length > 0
              ? `已选 ${selected.length} 份 · 约 ${totalChars} 字符`
              : "可只带走当前会话"}
          </span>
          <div className="ml-auto flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-[9px] border border-white/[0.08] px-3 py-1.5 text-[11px] text-white/45 transition hover:bg-white/[0.05]"
            >
              取消
            </button>
            {mode === "import" ? (
              <button
                type="button"
                onClick={() => onImport(selected)}
                className="flex items-center gap-1.5 rounded-[9px] bg-[#8fa8ff] px-3 py-1.5 text-[11px] font-medium text-[#101322] transition hover:bg-[#a3b7ff]"
              >
                带入当前会话
                <ArrowRight size={12} />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => onSwitch(target, selected)}
                className="flex items-center gap-1.5 rounded-[9px] bg-[#8fa8ff] px-3 py-1.5 text-[11px] font-medium text-[#101322] transition hover:bg-[#a3b7ff]"
              >
                新建并接管
                <ArrowRight size={12} />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
