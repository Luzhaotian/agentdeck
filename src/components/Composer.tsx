import { ArrowUp, AtSign, Command, Paperclip, Plus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { cn } from "../lib/cn";
import { AgentBadge } from "./AgentBadge";

type Props = {
  agentId: string;
  model: string;
  busy: boolean;
  onSend: (text: string) => void;
};

export function Composer({ agentId, model, busy, onSend }: Props) {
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
            agentdeck / main
          </span>
          <span>·</span>
          <span>2 files changed</span>
          <span className="ml-auto">上下文 38.2k / 200k</span>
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
              title="添加上下文"
              className="flex h-7 w-7 items-center justify-center rounded-[7px] text-white/32 transition hover:bg-white/[0.07] hover:text-white/65"
            >
              <Plus size={15} />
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
                onClick={submit}
                disabled={!value.trim() || busy}
                className={cn(
                  "flex h-[28px] w-[28px] items-center justify-center rounded-[8px] transition",
                  value.trim() && !busy
                    ? "bg-[#8fa8ff] text-[#101322] shadow-[0_4px_14px_rgba(143,168,255,0.35)] hover:bg-[#a3b7ff]"
                    : "bg-white/[0.07] text-white/25",
                )}
              >
                {busy ? (
                  <span className="h-3 w-3 animate-spin rounded-full border-[1.5px] border-white/25 border-t-white/70" />
                ) : (
                  <ArrowUp size={15} strokeWidth={2.4} />
                )}
              </button>
            </div>
          </div>
          <div className="mt-1.5 text-center text-[9px] tracking-[0.01em] text-white/18">
            AgentDeck 可能会调用本机 CLI 并修改文件 · 切换执行器时保留会话摘要
          </div>
        </div>
      </div>
    </div>
  );
}
