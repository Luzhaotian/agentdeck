import {
  Check,
  ChevronDown,
  ChevronsLeft,
  ChevronsRight,
  FolderGit2,
  History,
  Layers3,
  Pencil,
  Plus,
  Search,
  Settings2,
  Sparkles,
  TerminalSquare,
  Trash2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Session } from "../data";
import { sessionGroup, type Agent } from "../data";
import { cn } from "../lib/cn";
import type { DetectedAgent, EnvInfo } from "../lib/daemon";
import { AgentBadge } from "./AgentBadge";

type Props = {
  sessions: Session[];
  activeId: string;
  collapsed: boolean;
  /** Real CLI detection from agentd; null while loading / when it is offline. */
  detection: Record<string, DetectedAgent> | null;
  /** CLI executors plus the API providers from Settings. */
  catalog: Agent[];
  env: EnvInfo | null;
  branch: string | null;
  onToggle: () => void;
  onSelect: (id: string) => void;
  onNew: (agentId: string) => void;
  onOpenHandoff: () => void;
  /** Transcripts already on disk for this workspace (Claude Code / Codex / Cursor). */
  historyCount: number;
  onOpenHistory: () => void;
  onOpenSettings: () => void;
  /** Renames a session; an empty title is ignored by the caller. */
  onRename: (id: string, title: string) => void;
  /** Removes a session and its transcript. */
  onDelete: (id: string) => void;
};

function initials(user: string) {
  const clean = user.replace(/[^a-zA-Z0-9]/g, "");
  return (clean.slice(0, 2) || "ME").toUpperCase();
}

export function Sidebar({
  sessions,
  activeId,
  collapsed,
  detection,
  catalog,
  env,
  branch,
  onToggle,
  onSelect,
  onNew,
  onOpenHandoff,
  historyCount,
  onOpenHistory,
  onOpenSettings,
  onRename,
  onDelete,
}: Props) {
  const [query, setQuery] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  // Rename and delete live in the row itself: sessions had no way to be tidied
  // up, so a week of experiments left a wall of look-alike entries.
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [confirmId, setConfirmId] = useState<string | null>(null);
  // Groups fold individually and remember it: with six executors the Claude
  // Code list alone can push Cursor and Qoder past the fold of the window.
  const [folded, setFolded] = useState<Record<string, boolean>>(() => {
    try {
      const raw = localStorage.getItem("agentdeck.groups.folded");
      const parsed = raw ? (JSON.parse(raw) as unknown) : null;
      return parsed && typeof parsed === "object" ? (parsed as Record<string, boolean>) : {};
    } catch {
      return {};
    }
  });
  const toggleGroup = (id: string) => {
    setFolded((prev) => {
      const next = { ...prev, [id]: !prev[id] };
      try {
        localStorage.setItem("agentdeck.groups.folded", JSON.stringify(next));
      } catch {
        // A locked-down WebView can refuse storage; folding still works for
        // this run, it just will not be remembered.
      }
      return next;
    });
  };

  const startRename = (session: Session) => {
    setConfirmId(null);
    setEditingId(session.id);
    setDraft(session.title);
  };
  const commitRename = () => {
    if (editingId) onRename(editingId, draft.trim());
    setEditingId(null);
    setDraft("");
  };

  // ⌘K is advertised in the search box; the app dispatches this event.
  useEffect(() => {
    const focus = () => {
      searchRef.current?.focus();
      searchRef.current?.select();
    };
    window.addEventListener("agentdeck:focus-search", focus);
    return () => window.removeEventListener("agentdeck:focus-search", focus);
  }, []);

  const filtered = useMemo(() => {
    // Sessions imported purely as handoff sources have no row of their own; they
    // are still in `sessions` so the handoff summary can resolve their title.
    const visible = sessions.filter((item) => !item.hidden);
    const q = query.trim().toLowerCase();
    if (!q) return visible;
    return visible.filter(
      (item) => item.title.toLowerCase().includes(q) || item.preview.toLowerCase().includes(q),
    );
  }, [sessions, query]);

  const byAgent = useMemo(() => {
    const map = new Map<string, Session[]>();
    for (const agent of catalog) map.set(agent.id, []);
    for (const session of filtered) {
      const list = map.get(session.agent) ?? [];
      list.push(session);
      map.set(session.agent, list);
    }
    return map;
  }, [filtered]);

  /* Only groups whose CLI exists on this machine get a header; while detection
     is still loading we keep the known set so the panel is not empty. API-key
     providers are always "installed" once configured. */
  const isInstalled = useCallback(
    (agent: Agent) => {
      if (agent.kind === "api") return true;
      return detection ? Boolean(detection[agent.id]?.found) : true;
    },
    [detection],
  );
  const installed = useMemo(
    () => catalog.filter((agent) => isInstalled(agent)),
    [catalog, isInstalled],
  );
  const missing = useMemo(
    () => catalog.filter((agent) => agent.kind === "cli" && !isInstalled(agent)),
    [catalog, isInstalled],
  );

  const firstUsable =
    installed.find((agent) => detection?.[agent.id]?.wired ?? true) ?? installed[0];
  const visibleSessions = useMemo(
    // byAgent is a Map: Object.values() would always be empty here.
    () => Array.from(byAgent.values()).reduce((sum, list) => sum + list.length, 0),
    [byAgent],
  );

  return (
    <aside
      className={cn(
        "relative z-20 flex h-full shrink-0 flex-col border-r border-white/[0.055] sidebar-glass transition-[width] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]",
        collapsed ? "w-[72px]" : "w-[262px]",
      )}
    >
      <div data-tauri-drag-region="deep" className="h-[52px] shrink-0" />

      <div className={cn("flex items-center gap-2 px-3", collapsed && "justify-center px-0")}>
        <div className="flex h-[27px] w-[27px] shrink-0 items-center justify-center rounded-[8px] bg-gradient-to-br from-[#9db4ff] via-[#b48cff] to-[#7fd4c1] text-[#0b0c12] shadow-[0_6px_18px_rgba(143,168,255,0.28)]">
          <Layers3 size={15} strokeWidth={2.4} />
        </div>
        {!collapsed && (
          <div className="min-w-0 flex-1">
            <div className="text-[13px] font-semibold tracking-[-0.015em] text-white/92">
              AgentDeck
            </div>
            <div className="text-[9.5px] uppercase tracking-[0.14em] text-white/28">
              command deck
            </div>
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
            onClick={() => onNew(firstUsable?.id ?? "claude")}
            title={`新建会话 ⌘N${firstUsable ? "（" + firstUsable.name + "）" : ""}`}
            className="no-drag flex h-9 w-full items-center justify-center rounded-[10px] border border-white/[0.09] bg-white/[0.06] text-white/70 transition hover:bg-white/[0.1] hover:text-white"
          >
            <Plus size={16} />
          </button>
        ) : (
          <>
            <div className="no-drag glass-card flex w-full items-center gap-2 rounded-[10px] px-2.5 py-[7px] text-left">
              <FolderGit2 size={13} className="shrink-0 text-white/40" />
              <span
                title={env?.workspace}
                className="min-w-0 flex-1 truncate text-[11.5px] text-white/65"
              >
                {env?.workspaceName ?? "未连接工作区"}
              </span>
              {branch && (
                <span className="rounded bg-white/[0.06] px-1 py-0.5 text-[9px] text-white/30">
                  {branch}
                </span>
              )}
            </div>

            <div className="mt-2 flex h-[30px] items-center gap-2 rounded-[9px] border border-white/[0.055] bg-black/15 px-2.5 text-white/25 focus-within:border-white/[0.12]">
              <Search size={12} />
              <input
                ref={searchRef}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Escape") {
                    setQuery("");
                    event.currentTarget.blur();
                  }
                }}
                placeholder="搜索会话"
                className="min-w-0 flex-1 bg-transparent text-[11px] text-white/70 outline-none placeholder:text-white/25"
              />
              <span className="rounded border border-white/[0.07] px-1 text-[9px]">⌘K</span>
            </div>

            <button
              type="button"
              onClick={onOpenHandoff}
              className="no-drag mt-2 flex h-[30px] w-full items-center gap-2 rounded-[9px] border border-[#b48cff]/20 bg-[#b48cff]/[0.08] px-2.5 text-[11px] text-[#d4c4ff] transition hover:border-[#b48cff]/35 hover:bg-[#b48cff]/[0.14]"
            >
              <Sparkles size={12} />
              引入其他 Agent 的上下文
              <span className="ml-auto text-[9px] text-white/30">全局</span>
            </button>

            <button
              type="button"
              onClick={onOpenHistory}
              title="读取本机 Claude Code / Codex / Cursor 在这个工作区写下的对话记录"
              className="no-drag mt-1.5 flex h-[30px] w-full items-center gap-2 rounded-[9px] border border-[#7fd4c1]/18 bg-[#7fd4c1]/[0.06] px-2.5 text-[11px] text-[#a9e8da] transition hover:border-[#7fd4c1]/32 hover:bg-[#7fd4c1]/[0.11]"
            >
              <History size={12} />
              导入本机历史
              <span className="ml-auto text-[9px] text-white/30">
                {historyCount > 0 ? `${historyCount} 份` : "无"}
              </span>
            </button>
          </>
        )}
      </div>

      <div className={cn("mt-3 flex-1 overflow-y-auto pb-2", collapsed ? "px-2" : "px-2")}>
        {installed.map((agent) => {
          const items = byAgent.get(agent.id) ?? [];
          const detected = detection?.[agent.id];
          const loggedOut = detected?.auth === "missing";
          const usable = (detected?.wired ?? true) && !loggedOut;
          // Searching overrides folding: a hit hidden in a folded group would
          // look like "no results" to the user.
          const isFolded = !query && folded[agent.id] === true;
          if (query && items.length === 0) return null;
          return (
            <section key={agent.id} className="mb-2.5">
              {!collapsed ? (
                <div className="group/head flex items-center gap-1 rounded-[7px] px-1.5 py-1">
                  <button
                    type="button"
                    onClick={() => toggleGroup(agent.id)}
                    title={isFolded ? `展开 ${agent.name}` : `折叠 ${agent.name}`}
                    aria-expanded={!isFolded}
                    className="no-drag flex min-w-0 flex-1 items-center gap-1.5 rounded-[5px] py-0.5 text-left transition hover:bg-white/[0.04]"
                  >
                    <ChevronDown
                      size={11}
                      className={cn(
                        "shrink-0 text-white/25 transition-transform duration-200",
                        isFolded && "-rotate-90",
                      )}
                    />
                    <AgentBadge agentId={agent.id} size={16} catalog={catalog} />
                    <span className="min-w-0 shrink truncate text-[10.5px] font-medium tracking-[0.01em] text-white/45">
                      {agent.name}
                    </span>
                    {agent.kind === "api" && (
                      <span className="shrink-0 rounded-[3px] bg-[#8fa8ff]/10 px-1 text-[8px] text-[#a3b7ff]">
                        API
                      </span>
                    )}
                    {detected?.version && (
                      <span
                        title={`${detected.path ?? agent.id} · ${detected.version}`}
                        className="min-w-0 flex-1 truncate text-right text-[8.5px] tabular-nums text-white/22"
                      >
                        {detected.version}
                      </span>
                    )}
                    {!usable && (
                      <span
                        title={
                          loggedOut
                            ? `${agent.name} 已安装但未登录，先在终端登录再回来`
                            : `${agent.name} 的适配器还没接上`
                        }
                        className="shrink-0 rounded-[3px] bg-[#e8c48a]/10 px-1 text-[8px] text-[#e6c07b]"
                      >
                        {loggedOut ? "未登录" : "未接入"}
                      </span>
                    )}
                  </button>
                  <span className="ml-auto text-[9px] tabular-nums text-white/20">
                    {items.length}
                  </span>
                  <button
                    type="button"
                    onClick={() => onNew(agent.id)}
                    disabled={!usable}
                    title={
                      usable
                        ? `用 ${agent.name} 新建会话`
                        : loggedOut
                          ? `${agent.name} 未登录`
                          : `${agent.name} 的适配器还没接上`
                    }
                    className={cn(
                      "no-drag flex h-5 w-5 items-center justify-center rounded-[5px] transition",
                      usable
                        ? "text-white/25 hover:bg-white/[0.08] hover:text-white/75"
                        : "cursor-not-allowed text-white/12",
                    )}
                  >
                    <Plus size={12} />
                  </button>
                </div>
              ) : (
                <div className="mb-1 flex items-center justify-center gap-1">
                  <AgentBadge agentId={agent.id} size={18} catalog={catalog} />
                  <button
                    type="button"
                    onClick={() => onNew(agent.id)}
                    disabled={!usable}
                    title={usable ? `用 ${agent.name} 新建会话` : `${agent.name} 未接入`}
                    className={cn(
                      "no-drag flex h-5 w-5 items-center justify-center rounded-[5px] transition",
                      usable
                        ? "text-white/20 hover:bg-white/[0.08] hover:text-white/70"
                        : "text-white/10",
                    )}
                  >
                    <Plus size={11} />
                  </button>
                </div>
              )}

              {items.length === 0 && !collapsed && !query && !isFolded && (
                <div className="px-2 py-1.5 text-[9.5px] leading-relaxed text-white/18">
                  {agent.kind === "api"
                    ? "暂无会话"
                    : !detected?.path
                      ? "未检测到可执行文件"
                      : loggedOut
                        ? "未登录，暂不能新建会话"
                        : "暂无会话"}
                </div>
              )}

              <div className="space-y-0.5">
                {!isFolded &&
                  items.map((session, index) => {
                    const active = session.id === activeId;
                    // Buckets are derived from the timestamp on every render, so
                    // a session opened yesterday does not stay under 今天.
                    const group = sessionGroup(session);
                    const previous = items[index - 1];
                    const newGroup =
                      !collapsed && !query && (!previous || group !== sessionGroup(previous));
                    if (collapsed) {
                      return (
                        <button
                          key={session.id}
                          type="button"
                          title={session.title}
                          onClick={() => onSelect(session.id)}
                          className={cn(
                            "no-drag flex h-8 w-full items-center justify-center rounded-[8px] transition",
                            active ? "bg-white/[0.1]" : "hover:bg-white/[0.05]",
                          )}
                        >
                          <span
                            className={cn(
                              "h-[5px] w-[5px] rounded-full",
                              session.state === "running" ? "bg-[#7fd4c1]" : "bg-white/25",
                            )}
                          />
                        </button>
                      );
                    }
                    return (
                      <div key={session.id}>
                        {newGroup && (
                          <div className="mt-1.5 px-2 pb-0.5 pt-1 text-[8.5px] uppercase tracking-[0.12em] text-white/18">
                            {group}
                          </div>
                        )}
                        {editingId === session.id ? (
                          <div className="flex items-center gap-1 rounded-[10px] bg-white/[0.075] px-2 py-1.5">
                            <input
                              autoFocus
                              value={draft}
                              onChange={(event) => setDraft(event.target.value)}
                              onKeyDown={(event) => {
                                if (event.key === "Enter") commitRename();
                                if (event.key === "Escape") {
                                  setEditingId(null);
                                  setDraft("");
                                }
                              }}
                              onFocus={(event) => event.currentTarget.select()}
                              onBlur={commitRename}
                              maxLength={80}
                              aria-label="会话名称"
                              className="no-drag min-w-0 flex-1 rounded bg-black/25 px-1.5 py-0.5 text-[11.5px] text-white/90 outline-none ring-1 ring-white/15 focus:ring-[#9db4ff]/50"
                            />
                            <button
                              type="button"
                              onMouseDown={(event) => event.preventDefault()}
                              onClick={commitRename}
                              title="保存名称（回车）"
                              className="no-drag rounded p-0.5 text-[#7fd4c1] hover:bg-white/10"
                            >
                              <Check size={12} />
                            </button>
                            <button
                              type="button"
                              onMouseDown={(event) => event.preventDefault()}
                              onClick={() => {
                                setEditingId(null);
                                setDraft("");
                              }}
                              title="取消（Esc）"
                              className="no-drag rounded p-0.5 text-white/35 hover:bg-white/10"
                            >
                              <X size={12} />
                            </button>
                          </div>
                        ) : (
                          <div className="group relative" onMouseLeave={() => setConfirmId(null)}>
                            <button
                              type="button"
                              onClick={() => onSelect(session.id)}
                              onDoubleClick={() => startRename(session)}
                              className={cn(
                                "no-drag relative flex w-full items-start gap-2 rounded-[10px] px-2 py-2 pr-12 text-left transition",
                                active
                                  ? "bg-white/[0.085] shadow-[inset_0_1px_0_rgba(255,255,255,0.07)]"
                                  : "hover:bg-white/[0.04]",
                              )}
                            >
                              <span className="mt-[6px] flex w-1.5 shrink-0 justify-center">
                                <span
                                  className={cn(
                                    "h-[5px] w-[5px] rounded-full",
                                    session.state === "running"
                                      ? "bg-[#7fd4c1] shadow-[0_0_8px_rgba(127,212,193,0.7)] pulse-dot"
                                      : active
                                        ? "bg-white/45"
                                        : "bg-white/15",
                                  )}
                                />
                              </span>
                              <span className="min-w-0 flex-1">
                                <span className="flex items-center gap-1.5">
                                  <span className="truncate text-[11.5px] font-medium tracking-[-0.005em] text-white/85">
                                    {session.title}
                                  </span>
                                  {session.state === "running" && (
                                    <span className="shrink-0 rounded-[3px] bg-[#7fd4c1]/10 px-1 text-[8px] font-semibold uppercase tracking-[0.08em] text-[#7fd4c1]">
                                      live
                                    </span>
                                  )}
                                </span>
                                <span className="mt-[3px] block truncate text-[10px] leading-[1.45] text-white/30">
                                  {session.preview}
                                </span>
                                <span className="mt-[4px] flex items-center gap-1.5 text-[9px] text-white/22">
                                  <span className="max-w-[120px] truncate">{session.model}</span>
                                  <span className="text-white/12">·</span>
                                  <span className="shrink-0">{session.time}</span>
                                  {(session.handoffs?.length ?? 0) > 0 && (
                                    <span className="shrink-0 rounded bg-[#b48cff]/10 px-1 text-[8px] text-[#c4a7ff]">
                                      带 {session.handoffs?.length} 份记录
                                    </span>
                                  )}
                                </span>
                              </span>
                            </button>
                            <div className="absolute right-1 top-1.5 flex items-center gap-0.5 opacity-0 transition group-hover:opacity-100 focus-within:opacity-100">
                              <button
                                type="button"
                                onClick={() => startRename(session)}
                                title="重命名会话（也可双击标题）"
                                className="no-drag rounded p-1 text-white/30 transition hover:bg-white/10 hover:text-white/70"
                              >
                                <Pencil size={11} />
                              </button>
                              {confirmId === session.id ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setConfirmId(null);
                                    onDelete(session.id);
                                  }}
                                  title="再点一次确认删除"
                                  className="no-drag rounded bg-[#ff8080]/15 px-1.5 py-1 text-[9px] font-medium text-[#ffb2b2] transition hover:bg-[#ff8080]/25"
                                >
                                  删除？
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmId(session.id)}
                                  title="删除会话"
                                  className="no-drag rounded p-1 text-white/30 transition hover:bg-white/10 hover:text-[#ffb2b2]"
                                >
                                  <Trash2 size={11} />
                                </button>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
              </div>
            </section>
          );
        })}

        {!collapsed && query && filtered.length === 0 && (
          <p className="px-2 py-3 text-[10px] leading-relaxed text-white/25">
            没有匹配「{query}」的会话。按 Esc 清空搜索。
          </p>
        )}

        {!collapsed && missing.length > 0 && (
          <div className="mt-1 rounded-[9px] border border-white/[0.05] bg-black/10 px-2 py-2">
            <div className="flex items-center gap-1.5 text-[9px] uppercase tracking-[0.1em] text-white/22">
              <TerminalSquare size={10} />
              未检测到
            </div>
            <div className="mt-1 flex flex-wrap gap-1">
              {missing.map((agent) => (
                <span
                  key={agent.id}
                  title={`${agent.name}：PATH 里没有 ${agent.tagline}`}
                  className="rounded bg-white/[0.04] px-1.5 py-0.5 text-[9px] text-white/25"
                >
                  {agent.name}
                </span>
              ))}
            </div>
          </div>
        )}
      </div>

      <div className={cn("shrink-0 border-t border-white/[0.055] p-2", collapsed && "px-1.5")}>
        {!collapsed ? (
          <>
            <div className="glass-card mb-2 rounded-[10px] p-2.5">
              <div className="flex items-center gap-1.5 text-[10px] text-white/40">
                <Sparkles size={11} className="text-[#b48cff]" />
                本机实况
                <span className="ml-auto tabular-nums text-white/55">
                  {installed.filter((agent) => detection?.[agent.id]?.found).length} 个执行器
                </span>
              </div>
              <div className="mt-1.5 flex justify-between gap-2 text-[9px] text-white/25">
                <span className="shrink-0">
                  {visibleSessions > 0 ? `${visibleSessions} 个会话` : "还没有会话"}
                </span>
                <span className="truncate font-mono text-white/20">{env?.host ?? ""}</span>
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={onOpenSettings}
                title="设置 · API Key 供应商、自定义模型"
                className="no-drag flex h-7 w-7 items-center justify-center rounded-md text-white/30 transition hover:bg-white/[0.06] hover:text-white/65"
              >
                <Settings2 size={14} />
              </button>
              <div className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-1 py-1">
                <div className="flex h-5 w-5 items-center justify-center rounded-full bg-gradient-to-br from-[#f0c9a0] to-[#c78d8d] text-[9px] font-semibold text-[#2a1c16]">
                  {initials(env?.user ?? "me")}
                </div>
                <div className="min-w-0">
                  <div className="truncate text-[10.5px] text-white/60">
                    {env?.user ?? "本机用户"}
                  </div>
                  <div className="truncate text-[9px] text-white/25">
                    {env ? `agentd ${env.version}` : "agentd 未连接"}
                  </div>
                </div>
              </div>
            </div>
          </>
        ) : (
          <div className="flex flex-col items-center gap-1.5">
            <button
              type="button"
              onClick={onOpenSettings}
              title="设置"
              className="no-drag flex h-7 w-7 items-center justify-center rounded-md text-white/30 transition hover:bg-white/[0.06] hover:text-white/65"
            >
              <Settings2 size={14} />
            </button>
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-gradient-to-br from-[#f0c9a0] to-[#c78d8d] text-[9px] font-semibold text-[#2a1c16]">
              {initials(env?.user ?? "me")}
            </span>
          </div>
        )}
      </div>
    </aside>
  );
}
