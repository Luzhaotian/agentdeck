import {
  ArrowUp,
  AtSign,
  Command,
  GitBranch,
  Paperclip,
  Plus,
  ShieldAlert,
  ShieldCheck,
  Square,
  Waypoints,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { cn } from "../lib/cn";
import { AgentBadge } from "./AgentBadge";

type Props = {
  agentId: string;
  model: string;
  busy: boolean;
  branch?: string | null;
  changedFiles?: number | null;
  contextChars?: number;
  contextBudget?: number;
  /** Branch of the isolated worktree this session runs in, when enabled. */
  worktreeBranch?: string | null;
  worktreeBusy?: boolean;
  /** Whether the next turn may run Bash/git/tests without a permission prompt. */
  autoApprove?: boolean;
  onSend: (text: string) => void;
  onCancel: () => void;
  onOpenHandoff: () => void;
  onToggleWorktree: () => void;
  onToggleAutoApprove: () => void;
};

export function Composer({
  agentId,
  model,
  busy,
  branch,
  changedFiles,
  contextChars,
  contextBudget,
  worktreeBranch,
  worktreeBusy,
  autoApprove,
  onSend,
  onCancel,
  onOpenHandoff,
  onToggleWorktree,
  onToggleAutoApprove,
}: Props) {
  const [value, setValue] = useState("");
  const ref = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    node.style.height = "auto";
    node.style.height = Math.min(node.scrollHeight, 168) + "px";
  }, [value]);

  const submit = () => {
    const text = value.trim();
    if (!text || busy) return;
    onSend(text);
    setValue("");
  };

  return (
    <div className="relative z-20 shrink-0 px-7 pb-4">
      <div className="pointer-events-none absolute -top-10 left-0 right-0 h-10 bg-gradient-to-t from-[#0a0a0f]/70 to-transparent" />
      <div className="mx-auto w-full max-w-[780px]">
        <div className="mb-2 flex items-center gap-1.5 text-[9.5px] text-white/25">
          <span className="rounded border border-white/[0.07] bg-white/[0.03] px-1.5 py-[1px]">
            agentdeck / {worktreeBranch ?? branch ?? "main"}
          </span>
          {worktreeBranch && (
            <span className="rounded border border-[#7fd4c1]/25 bg-[#7fd4c1]/[0.08] px-1.5 py-[1px] text-[#a8e6d8]/90">
              隔离工作树
            </span>
          )}
          {typeof changedFiles === "number" && changedFiles > 0 && (
            <>
              <span>·</span>
              <span>
                {changedFiles} {changedFiles === 1 ? "file" : "files"} changed
              </span>
            </>
          )}
          {typeof contextChars === "number" && typeof contextBudget === "number" && (
            <span className="ml-auto">
              上下文 {contextChars.toLocaleString()} / {contextBudget.toLocaleString()} 字符
            </span>
          )}
        </div>

        <div className="composer-glass rounded-[18px] p-2.5">
          <textarea
            ref={ref}
            rows={2}
            value={value}
            placeholder="描述任务，或 @ 引用文件…"
            onChange={(event) => setValue(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                submit();
              }
            }}
            className="max-h-[168px] w-full resize-none bg-transparent px-1.5 py-1 text-[13px] leading-[1.6] text-white/88 outline-none placeholder:text-white/25"
          />

          <div className="mt-1 flex items-center gap-1">
            <button
              type="button"
              title="引入其他 Agent 的上下文"
              onClick={onOpenHandoff}
              className="flex h-7 w-7 items-center justify-center rounded-[7px] text-white/32 transition hover:bg-white/[0.07] hover:text-white/65"
            >
              <Waypoints size={14} />
            </button>
            <button
              type="button"
              title="附加文件"
              className="flex h-7 w-7 items-center justify-center rounded-[7px] text-white/32 transition hover:bg-white/[0.07] hover:text-white/65"
            >
              <Paperclip size={13} />
            </button>
            <button
              type="button"
              onClick={onToggleWorktree}
              disabled={worktreeBusy}
              title={
                worktreeBranch
                  ? `退出隔离工作树 ${worktreeBranch}`
                  : "在隔离工作树里运行：开一条 agentdeck/run-* 分支，主工作区不动"
              }
              className={cn(
                "flex h-7 items-center gap-1 rounded-[7px] px-1.5 text-[10px] transition",
                worktreeBranch
                  ? "bg-[#7fd4c1]/[0.12] text-[#a8e6d8] hover:bg-[#7fd4c1]/[0.18]"
                  : "text-white/32 hover:bg-white/[0.07] hover:text-white/65",
              )}
            >
              <GitBranch size={13} className={worktreeBusy ? "animate-pulse" : undefined} />
              {worktreeBranch ? "隔离中" : ""}
            </button>
            <button
              type="button"
              onClick={onToggleAutoApprove}
              title={
                autoApprove
                  ? "自动批准命令：开 · 执行器可以跑 Bash、git、测试，不再弹权限（点按关闭）"
                  : "自动批准命令：关 · 只自动接受文件编辑，Bash / git / 测试会被拒绝"
              }
              aria-pressed={autoApprove}
              className={cn(
                "flex h-7 items-center gap-1 rounded-[7px] px-1.5 text-[10px] transition",
                autoApprove
                  ? "bg-[#e6c07b]/[0.14] text-[#f0d49b] hover:bg-[#e6c07b]/[0.2]"
                  : "text-white/32 hover:bg-white/[0.07] hover:text-white/65",
              )}
            >
              {autoApprove ? <ShieldCheck size={13} /> : <ShieldAlert size={13} />}
              {autoApprove ? "自动批准" : ""}
            </button>
            <button
              type="button"
              title="引用文件"
              className="flex h-7 w-7 items-center justify-center rounded-[7px] text-white/32 transition hover:bg-white/[0.07] hover:text-white/65"
            >
              <AtSign size={13} />
            </button>

            <div className="ml-2 flex items-center gap-1.5 rounded-[7px] border border-white/[0.06] bg-white/[0.035] px-1.5 py-[3px]">
              <AgentBadge agentId={agentId} size={14} />
              <span className="max-w-[150px] truncate text-[10px] text-white/45">{model}</span>
            </div>

            <div className="ml-auto flex items-center gap-2">
              <span className="hidden items-center gap-1 text-[9.5px] text-white/22 sm:flex">
                <Command size={9} /> ↵ 发送
              </span>
              <button
                type="button"
                onClick={busy ? onCancel : submit}
                disabled={!busy && !value.trim()}
                title={busy ? "停止这一轮" : "发送"}
                className={cn(
                  "flex h-[28px] w-[28px] items-center justify-center rounded-[8px] transition",
                  busy
                    ? "bg-[#f2a0a0]/15 text-[#f2a0a0] hover:bg-[#f2a0a0]/25"
                    : value.trim()
                      ? "bg-[#8fa8ff] text-[#101322] shadow-[0_4px_14px_rgba(143,168,255,0.35)] hover:bg-[#a3b7ff]"
                      : "bg-white/[0.07] text-white/25",
                )}
              >
                {busy ? <Square size={11} fill="currentColor" /> : <ArrowUp size={15} strokeWidth={2.4} />}
              </button>
            </div>
          </div>
          <div className="mt-1.5 text-center text-[9px] tracking-[0.01em] text-white/18">
            AgentDeck 会调用本机 CLI 并可能修改文件 · 每轮自动携带会话与交接摘要
          </div>
        </div>
      </div>
    </div>
  );
}