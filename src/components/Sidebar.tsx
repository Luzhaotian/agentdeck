import {
  ChevronDown,
  ChevronsLeft,
  ChevronsRight,
  FolderGit2,
  Layers3,
  Plus,
  Search,
  Settings2,
  Sparkles,
} from "lucide-react";
import type { Session } from "../data";
import { cn } from "../lib/cn";
import { AgentBadge } from "./AgentBadge";

type Props = {
  sessions: Session[];
  activeId: string;
  collapsed: boolean;
  onToggle: () => void;
  onSelect: (id: string) => void;
  onNew: () => void;
};

const groups: Session["group"][] = ["今天", "昨天", "更早"];

export function Sidebar({ sessions, activeId, collapsed, onToggle, onSelect, onNew }: Props) {
  return (
    <aside
      className={cn(
        "relative z-20 flex h-full shrink-0 flex-col border-r border-white/[0.055] sidebar-glass transition-[width] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]",
        collapsed ? "w-[72px]" : "w-[254px]",
      )}
    >
      <div data-tauri-drag-region className="h-[52px] shrink-0" />

      <div className={cn("flex items-center gap-2 px-3", collapsed && "justify-center px-0")}>
        <div className="flex h-[27px] w-[27px] shrink-0 items-center justify-center rounded-[8px] bg-gradient-to-br from-[#9db4ff] via-[#b48cff] to-[#7fd4c1] text-[#0b0c12] shadow-[0_6px_18px_rgba(143,168,255,0.28)]">
          <Layers3 size={15} strokeWidth={2.4} />
        </div>
        {!collapsed && (
          <div className="min-w-0 flex-1">
            <div className="text-[13px] font-semibold tracking-[-0.015em] text-white/92">AgentDeck</div>
            <div className="text-[9.5px] uppercase tracking-[0.14em] text-white/28">command deck</div>
          </div>
        )}
        {!collapsed && (
          <button
            type="button"
            onClick={onToggle}
            title="收起侧边栏 ⌘B"
            className="no-drag flex h-6 w-6 items-center justify-center rounded-md text-white/30 transition hover:bg-white/[0.07] hover:text-white/70"
          >
            <ChevronsLeft size={14} />
          </button>
        )}
      </div>

      {collapsed && (
        <button
          type="button"
          onClick={onToggle}
          title="展开侧边栏 ⌘B"
          className="no-drag mx-auto mt-3 flex h-7 w-7 items-center justify-center rounded-md text-white/30 transition hover:bg-white/[0.07] hover:text-white/70"
        >
          <ChevronsRight size={14} />
        </button>
      )}

      <div className={cn("mt-4", collapsed ? "px-2" : "px-3")}>
        {collapsed ? (
          <button
            type="button"
            onClick={onNew}
            title="新建会话 ⌘N"
            className="no-drag flex h-9 w-full items-center justify-center rounded-[10px] border border-white/[0.09] bg-white/[0.06] text-white/70 transition hover:bg-white/[0.1] hover:text-white"
          >
            <Plus size={16} />
          </button>
        ) : (
          <>
            <button
              type="button"
              className="no-drag glass-card glass-card-hover flex w-full items-center gap-2 rounded-[10px] px-2.5 py-[7px] text-left transition"
            >
              <FolderGit2 size={13} className="text-white/40" />
              <span className="min-w-0 flex-1 truncate text-[11.5px] text-white/65">agentdeck</span>
              <span className="rounded bg-white/[0.06] px-1 py-0.5 text-[9px] text-white/30">main</span>
              <ChevronDown size={12} className="text-white/25" />
            </button>

            <button
              type="button"
              onClick={onNew}
              className="no-drag mt-2 flex h-[34px] w-full items-center gap-2 rounded-[10px] border border-[#8fa8ff]/20 bg-[#8fa8ff]/[0.11] px-2.5 text-[12px] font-medium text-[#c2d0ff] transition hover:border-[#8fa8ff]/35 hover:bg-[#8fa8ff]/[0.17]"
            >
              <Plus size={14} />
              新建会话
              <span className="ml-auto rounded border border-white/[0.08] bg-black/20 px-1 py-[1px] text-[9px] font-normal text-white/30">
                ⌘N
              </span>
            </button>

            <div className="mt-2 flex h-[30px] items-center gap-2 rounded-[9px] border border-white/[0.055] bg-black/15 px-2.5 text-white/25">
              <Search size={12} />
              <span className="flex-1 text-[11px]">搜索会话</span>
              <span className="rounded border border-white/[0.07] px-1 text-[9px]">⌘K</span>
            </div>
          </>
        )}
      </div>

      <div className={cn("mt-3 flex-1 overflow-y-auto pb-2", collapsed ? "px-2" : "px-2")}>
        {groups.map((group) => {
          const items = sessions.filter((item) => item.group === group);
          if (items.length === 0) return null;
          return (
            <div key={group} className="mb-3">
              {!collapsed && (
                <div className="px-2 pb-1 pt-1 text-[9.5px] font-medium uppercase tracking-[0.13em] text-white/25">
                  {group}
                </div>
              )}
              <div className="space-y-0.5">
                {items.map((session) => {
                  const active = session.id === activeId;
                  if (collapsed) {
                    return (
                      <button
                        key={session.id}
                        type="button"
                        title={session.title}
                        onClick={() => onSelect(session.id)}
                        className={cn(
                          "no-drag flex h-9 w-full items-center justify-center rounded-[9px] transition",
                          active ? "bg-white/[0.1]" : "hover:bg-white/[0.05]",
                        )}
                      >
                        <AgentBadge agentId={session.agent} size={20} />
                      </button>
                    );
                  }
                  return (
                    <button
                      key={session.id}
                      type="button"
                      onClick={() => onSelect(session.id)}
                      className={cn(
                        "no-drag group relative flex w-full items-start gap-2.5 rounded-[10px] px-2 py-2 text-left transition",
                        active
                          ? "bg-white/[0.085] shadow-[inset_0_1px_0_rgba(255,255,255,0.07)]"
                          : "hover:bg-white/[0.04]",
                      )}
                    >
                      <span className="mt-[6px] flex w-2 shrink-0 justify-center">
                        <span
                          className={cn(
                            "h-[6px] w-[6px] rounded-full",
                            session.state === "running"
                              ? "bg-[#7fd4c1] shadow-[0_0_8px_rgba(127,212,193,0.7)] pulse-dot"
                              : active
                                ? "bg-white/45"
                                : "bg-white/18",
                          )}
                        />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-1.5">
                          <span className="truncate text-[12px] font-medium tracking-[-0.005em] text-white/85">
                            {session.title}
                          </span>
                          {session.state === "running" && (
                            <span className="shrink-0 rounded-[3px] bg-[#7fd4c1]/10 px-1 text-[8px] font-semibold uppercase tracking-[0.08em] text-[#7fd4c1]">
                              live
                            </span>
                          )}
                        </span>
                        <span className="mt-[3px] block truncate text-[10.5px] leading-[1.45] text-white/33">
                          {session.preview}
                        </span>
                        <span className="mt-[5px] flex items-center gap-1.5 text-[9.5px] text-white/26">
                          <AgentBadge agentId={session.agent} size={13} />
                          <span className="truncate">{session.model}</span>
                          <span className="text-white/15">·</span>
                          <span className="shrink-0">{session.time}</span>
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>

      <div className={cn("shrink-0 border-t border-white/[0.055] p-2", collapsed && "px-1.5")}>
        {!collapsed ? (
          <>
            <div className="glass-card mb-2 rounded-[10px] p-2.5">
              <div className="flex items-center gap-1.5 text-[10px] text-white/40">
                <Sparkles size={11} className="text-[#b48cff]" />
                本月用量
                <span className="ml-auto text-white/60">62%</span>
              </div>
              <div className="mt-2 h-[3px] overflow-hidden rounded-full bg-white/[0.08]">
                <div className="usage-bar h-full w-[62%] rounded-full" />
              </div>
              <div className="mt-1.5 flex justify-between text-[9px] text-white/25">
                <span>124k / 200k tokens</span>
                <span>12 月 3 日重置</span>
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                className="no-drag flex h-7 w-7 items-center justify-center rounded-md text-white/30 transition hover:bg-white/[0.06] hover:text-white/65"
              >
                <Settings2 size={14} />
              </button>
              <div className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-1 py-1">
                <div className="flex h-5 w-5 items-center justify-center rounded-full bg-gradient-to-br from-[#f0c9a0] to-[#c78d8d] text-[9px] font-semibold text-[#2a1c16]">
                  LZ
                </div>
                <div className="min-w-0">
                  <div className="truncate text-[10.5px] text-white/60">Lu Zhaotian</div>
                  <div className="text-[9px] text-white/25">Personal</div>
                </div>
              </div>
            </div>
          </>
        ) : (
          <button
            type="button"
            className="no-drag mx-auto flex h-8 w-8 items-center justify-center rounded-full bg-gradient-to-br from-[#f0c9a0] to-[#c78d8d] text-[9px] font-semibold text-[#2a1c16]"
          >
            LZ
          </button>
        )}
      </div>
    </aside>
  );
}
