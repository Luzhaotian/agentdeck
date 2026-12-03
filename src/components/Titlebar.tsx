import { ChevronRight, PanelRight, Search, SlidersHorizontal, Waypoints } from "lucide-react";
import type { Session } from "../data";
import { cn } from "../lib/cn";
import { ModelPicker } from "./ModelPicker";

type Props = {
  session: Session;
  agentId: string;
  model: string;
  contextOpen: boolean;
  onModelChange: (agentId: string, model: string) => void;
  onToggleContext: () => void;
  onOpenHandoff: () => void;
};

export function Titlebar({
  session,
  agentId,
  model,
  contextOpen,
  onModelChange,
  onToggleContext,
  onOpenHandoff,
}: Props) {
  return (
    <header
      data-tauri-drag-region="deep"
      className="relative z-30 flex h-[52px] shrink-0 items-center gap-3 border-b border-white/[0.055] titlebar-glass px-4"
    >
      <div className="min-w-0">
        <div className="flex items-center gap-1 text-[9.5px] tracking-[0.02em] text-white/28">
          <span>agentdeck</span>
          <ChevronRight size={9} className="text-white/18" />
          <span className="truncate">sessions</span>
        </div>
        <div className="mt-[1px] flex items-center gap-2">
          <h1 className="max-w-[340px] truncate text-[13px] font-semibold tracking-[-0.01em] text-white/88">
            {session.title}
          </h1>
          <span
            className={cn(
              "rounded-[4px] px-1.5 py-[1px] text-[8.5px] font-medium uppercase tracking-[0.1em]",
              session.state === "running"
                ? "bg-[#7fd4c1]/10 text-[#7fd4c1]"
                : "bg-white/[0.05] text-white/30",
            )}
          >
            {session.state === "running" ? "running" : "idle"}
          </span>
        </div>
      </div>

      <div className="ml-auto flex items-center gap-1.5">
        <button
          type="button"
          onClick={onOpenHandoff}
          title="引入 / 交接上下文 ⇧⌘H"
          className="no-drag flex h-8 items-center gap-1.5 rounded-[9px] border border-[#b48cff]/20 bg-[#b48cff]/[0.07] px-2 text-[10.5px] text-[#d4c4ff] transition hover:border-[#b48cff]/40 hover:bg-[#b48cff]/[0.13]"
        >
          <Waypoints size={13} />
          交接
        </button>
        <button
          type="button"
          title="搜索 ⌘K"
          className="no-drag flex h-8 w-8 items-center justify-center rounded-[9px] text-white/32 transition hover:bg-white/[0.06] hover:text-white/70"
        >
          <Search size={14} />
        </button>
        <button
          type="button"
          title="会话参数"
          className="no-drag flex h-8 w-8 items-center justify-center rounded-[9px] text-white/32 transition hover:bg-white/[0.06] hover:text-white/70"
        >
          <SlidersHorizontal size={14} />
        </button>
        <div className="mx-1 h-4 w-px bg-white/[0.07]" />
        <ModelPicker agentId={agentId} model={model} onChange={onModelChange} />
        <button
          type="button"
          title="上下文面板"
          onClick={onToggleContext}
          className={cn(
            "no-drag flex h-8 w-8 items-center justify-center rounded-[9px] transition",
            contextOpen
              ? "bg-white/[0.08] text-white/75"
              : "text-white/32 hover:bg-white/[0.06] hover:text-white/70",
          )}
        >
          <PanelRight size={14} />
        </button>
      </div>
    </header>
  );
}