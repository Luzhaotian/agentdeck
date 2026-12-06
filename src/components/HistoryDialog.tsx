import { ArrowRight, Check, FileText, History, X } from "lucide-react";
import { useEffect, useState } from "react";
import { cn } from "../lib/cn";
import type { HistorySession } from "../lib/daemon";
import { AgentBadge } from "./AgentBadge";

type Props = {
  open: boolean;
  sessions: HistorySession[];
  loading: boolean;
  error?: string | null;
  /** Keys of sessions already on the deck, so repeats are labelled instead of hidden. */
  existing?: string[];
  /** Whether a session is open to receive a handoff. */
  canHandoff?: boolean;
  onClose: () => void;
  onImport: (ids: string[], mode: "session" | "handoff") => void;
};

const agentLabel: Record<HistorySession["agent"], string> = {
  claude: "Claude Code",
  codex: "Codex",
  cursor: "Cursor Agent",
};

function relative(iso: string) {
  const at = new Date(iso).getTime();
  if (!Number.isFinite(at)) return "";
  const minutes = Math.floor((Date.now() - at) / 60_000);
  if (minutes < 1) return "刚刚";
  if (minutes < 60) return `${minutes} 分钟前`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} 小时前`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days} 天前`;
  return new Date(iso).toLocaleDateString("zh-CN");
}

/** Picks transcripts the other CLIs already wrote for this workspace. */
export function HistoryDialog({
  open,
  sessions,
  loading,
  error,
  existing = [],
  canHandoff = false,
  onClose,
  onImport,
}: Props) {
  const [selected, setSelected] = useState<string[]>([]);

  useEffect(() => {
    if (open) setSelected([]);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const handler = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [open, onClose]);

  if (!open) return null;

  const doneCount = sessions.filter((item) =>
    existing.includes(item.agent + "|" + item.title),
  ).length;

  const toggle = (id: string) =>
    setSelected((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]));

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
          <div className="mt-0.5 flex h-8 w-8 items-center justify-center rounded-[9px] bg-[#7fd4c1]/12 text-[#9de6d6]">
            <History size={15} />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-[13.5px] font-semibold text-white/90">导入本机历史</div>
            <p className="mt-0.5 text-[10.5px] leading-relaxed text-white/35">
              读取这个工作区里 Claude Code / Codex / Cursor 已经写下的对话记录。只读，不会改动
              原来的文件；导入成会话就可以接着聊，带进当前会话则只作为下一轮的交接摘要。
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

        <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
          {loading && <div className="py-10 text-center text-[11px] text-white/30">正在读取…</div>}
          {!loading && error && (
            <div className="py-10 text-center text-[11px] text-[#f2a0a0]">读取失败：{error}</div>
          )}
          {!loading && !error && sessions.length === 0 && (
            <div className="px-6 py-10 text-center text-[11px] leading-relaxed text-white/30">
              这个工作区还没被 Claude Code / Codex / Cursor 写过。
              <br />
              先在终端里用它们跑一次，再回来刷新。
            </div>
          )}
          <div className="space-y-2">
            {sessions.map((session) => {
              const on = selected.includes(session.id);
              // Importing a repeat just jumps to the session that already exists,
              // so say so up front rather than looking like a duplicate.
              const done = existing.includes(session.agent + "|" + session.title);
              return (
                <button
                  key={session.id}
                  type="button"
                  onClick={() => toggle(session.id)}
                  className={cn(
                    "flex w-full items-start gap-2.5 rounded-[11px] border px-3 py-2.5 text-left transition",
                    on
                      ? "border-[#7fd4c1]/35 bg-[#7fd4c1]/[0.07]"
                      : "border-white/[0.055] bg-white/[0.025] hover:bg-white/[0.045]",
                  )}
                >
                  <span
                    className={cn(
                      "mt-[2px] flex h-[15px] w-[15px] shrink-0 items-center justify-center rounded-[4px] border",
                      on
                        ? "border-[#7fd4c1] bg-[#7fd4c1] text-[#101322]"
                        : "border-white/20 text-transparent",
                    )}
                  >
                    <Check size={10} strokeWidth={3.2} />
                  </span>
                  <AgentBadge agentId={session.agent} size={18} className="mt-[1px]" />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5">
                      <span className="truncate text-[11.5px] font-medium text-white/80">
                        {session.title}
                      </span>
                      <span className="shrink-0 text-[9px] text-white/25">
                        {relative(session.updatedAt)}
                      </span>
                      {done && (
                        <span className="shrink-0 rounded-[4px] bg-white/[0.07] px-1.5 py-[1px] text-[8.5px] text-white/35">
                          已导入
                        </span>
                      )}
                    </span>
                    <span className="mt-1 flex items-center gap-2 text-[9px] text-white/22">
                      <FileText size={9} />
                      {agentLabel[session.agent]} · {session.turnCount} 条消息
                    </span>
                    <span className="mt-0.5 block truncate font-mono text-[9px] text-white/18">
                      {session.file}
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
              ? `已选 ${selected.length} 份记录`
              : sessions.length > 0
                ? `共 ${sessions.length} 份可导入${doneCount > 0 ? `，${doneCount} 份已导入` : ""}`
                : "没有可导入的记录"}
          </span>
          <div className="ml-auto flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-[9px] border border-white/[0.08] px-3 py-1.5 text-[11px] text-white/45 transition hover:bg-white/[0.05]"
            >
              取消
            </button>
            {canHandoff && (
              <button
                type="button"
                disabled={selected.length === 0}
                onClick={() => onImport(selected, "handoff")}
                title="把记录压缩成一份交接摘要挂到当前会话，不新建会话；下一轮请求生效"
                className={cn(
                  "rounded-[9px] border px-3 py-1.5 text-[11px] transition",
                  selected.length === 0
                    ? "cursor-not-allowed border-white/[0.06] text-white/20"
                    : "border-[#b48cff]/25 text-[#c4a7ff] hover:bg-[#b48cff]/[0.08]",
                )}
              >
                带进当前会话
              </button>
            )}
            <button
              type="button"
              disabled={selected.length === 0}
              onClick={() => onImport(selected, "session")}
              className={cn(
                "flex items-center gap-1.5 rounded-[9px] px-3 py-1.5 text-[11px] font-medium transition",
                selected.length === 0
                  ? "cursor-not-allowed bg-white/[0.06] text-white/25"
                  : "bg-[#7fd4c1] text-[#101322] hover:bg-[#94e3d0]",
              )}
            >
              导入为会话
              <ArrowRight size={12} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
