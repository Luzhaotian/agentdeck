import {
  Check,
  FileCode2,
  GitBranch,
  ListChecks,
  Loader2,
  RefreshCw,
  Sparkles,
  Waypoints,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { Agent, Block, Message, Session } from "../data";
import { agents } from "../data";
import { messageText } from "../lib/context";
import { loadGitDiff, loadGitState, type GitDiff, type GitState, type Task } from "../lib/daemon";
import { cn } from "../lib/cn";
import { AgentBadge } from "./AgentBadge";
import { TasksTab } from "./TasksTab";

type Tab = "context" | "changes" | "tasks" | "plan";

const tabs: { id: Tab; label: string }[] = [
  { id: "context", label: "上下文" },
  { id: "changes", label: "变更" },
  { id: "tasks", label: "任务" },
  { id: "plan", label: "计划" },
];

type Props = {
  open: boolean;
  onClose: () => void;
  session: Session;
  messages: Message[];
  sessions: Session[];
  onRemoveHandoff: (id: string) => void;
  /** CLI executors plus API providers, for names and badges. */
  catalog?: Agent[];
  tasks: Task[];
  taskPlanning: boolean;
  taskBusy: boolean;
  autoApprove: boolean;
  onDispatch: (goal: string) => void;
  onCancelTask: (id: string) => void;
  onMergeTask: (id: string) => void;
  onDiscardTask: (id: string) => void;
  onClearTasks: () => void;
};

export function ContextPanel({
  open,
  onClose,
  session,
  messages,
  sessions,
  onRemoveHandoff,
  catalog = agents,
  tasks,
  taskPlanning,
  taskBusy,
  autoApprove,
  onDispatch,
  onCancelTask,
  onMergeTask,
  onDiscardTask,
  onClearTasks,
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
            catalog={catalog}
          />
        )}
        {tab === "changes" && (
          <ChangesTab messages={messages} active cwd={session.worktree?.path} />
        )}
        {tab === "tasks" && (
          <TasksTab
            tasks={tasks}
            planning={taskPlanning}
            autoApprove={autoApprove}
            busy={taskBusy}
            onDispatch={onDispatch}
            onCancel={onCancelTask}
            onMerge={onMergeTask}
            onDiscard={onDiscardTask}
            onClear={onClearTasks}
          />
        )}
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
  catalog = agents,
}: {
  session: Session;
  messages: Message[];
  sessions: Session[];
  onRemoveHandoff: (id: string) => void;
  catalog?: Agent[];
}) {
  const agent = catalog.find((item) => item.id === session.agent) ?? catalog[0] ?? agents[0];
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
          <AgentBadge agentId={session.agent} size={15} catalog={catalog} />
          <span className="truncate text-[11px] text-white/70">{session.model}</span>
        </div>
        <div className="mt-1 text-[9.5px] text-white/28">{agent?.name}</div>
        <div className="mt-2.5 flex items-center justify-between text-[9px] text-white/25">
          <span>本轮上下文预算</span>
          <span className="text-white/45">{chars.toLocaleString()} / 14,000 字符</span>
        </div>
        <div className="mt-1.5 h-[3px] overflow-hidden rounded-full bg-white/[0.07]">
          <div className="h-full rounded-full bg-[#9db4ff]" style={{ width: percent + "%" }} />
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

const statusTone: Record<string, string> = {
  A: "text-[#7fd4c1]",
  M: "text-[#e6c07b]",
  D: "text-[#f2a0a0]",
  R: "text-[#9db4ff]",
  U: "text-[#f2a0a0]",
};

function repoNotice(state: GitState | null, loading: boolean) {
  if (loading) return "正在读取 git 状态…";
  if (!state) return "读取 git 状态失败：agentd 没有响应。点右上角刷新重试。";
  const detail = state.error ? "（" + state.error + "）" : "";
  return "agentd 的工作目录不是 git 仓库" + detail + "，只能显示会话里的结构化变更。";
}

function ChangesTab({
  messages,
  active = false,
  cwd,
}: {
  messages: Message[];
  active?: boolean;
  /** Worktree the session runs in; falls back to the daemon workspace. */
  cwd?: string;
}) {
  const diffs = useMemo(
    () =>
      messages.flatMap((message) =>
        message.blocks.filter(
          (block): block is Extract<Block, { kind: "diff" }> => block.kind === "diff",
        ),
      ),
    [messages],
  );
  const tools = useMemo(
    () =>
      messages.flatMap((message) =>
        message.blocks.filter(
          (block): block is Extract<Block, { kind: "tool" }> => block.kind === "tool",
        ),
      ),
    [messages],
  );

  const [state, setState] = useState<GitState | null>(null);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<string | null>(null);
  const [diff, setDiff] = useState<GitDiff | null>(null);
  const [diffLoading, setDiffLoading] = useState(false);

  // The panel stays mounted across session switches, so `cwd` has to be a
  // dependency: a session pinned to a worktree must not keep reading the main
  // checkout's tree (or its patch) after you switch to it.
  const refresh = useCallback(async () => {
    setLoading(true);
    const next = await loadGitState(cwd);
    setState(next);
    setLoading(false);
  }, [cwd]);

  useEffect(() => {
    setSelected(null);
    setDiff(null);
    void refresh();
  }, [refresh]);

  // Keep the panel in sync with the workspace while it is visible: a turn that
  // just ended already changed files on disk, and the footer's git status would
  // otherwise drift from what this tab shows.
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => void refresh(), 8000);
    return () => window.clearInterval(timer);
  }, [active, refresh]);

  useEffect(() => {
    if (!selected) {
      setDiff(null);
      return;
    }
    let alive = true;
    setDiffLoading(true);
    void loadGitDiff(selected, cwd).then((result) => {
      if (!alive) return;
      setDiff(result);
      setDiffLoading(false);
    });
    return () => {
      alive = false;
    };
  }, [selected, cwd]);

  const files = state?.files ?? [];
  const additions = files.reduce((sum, file) => sum + file.additions, 0);
  const deletions = files.reduce((sum, file) => sum + file.deletions, 0);

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-1.5 px-1">
        <GitBranch size={11} className="shrink-0 text-[#9db4ff]" />
        <span className="min-w-0 flex-1 truncate text-[10px] text-white/55">
          {state?.repo ? state.branch : "工作区"}
        </span>
        <button
          type="button"
          onClick={() => {
            setSelected(null);
            void refresh();
          }}
          title="刷新 git 状态"
          className="flex h-5 w-5 items-center justify-center rounded text-white/25 transition hover:bg-white/[0.06] hover:text-white/60"
        >
          <RefreshCw size={10} className={loading ? "animate-spin" : undefined} />
        </button>
      </div>

      {state?.repo ? (
        <>
          {(files.length > 0 || (state.ahead ?? 0) > 0 || (state.behind ?? 0) > 0) && (
            <div className="flex items-center gap-2 px-1 text-[9px] text-white/28">
              <span>
                {files.length} 个文件 · <span className="text-[#7fd4c1]">+{additions}</span>{" "}
                <span className="text-[#f2a0a0]">−{deletions}</span>
              </span>
              {(state.ahead ?? 0) > 0 && <span>↑{state.ahead}</span>}
              {(state.behind ?? 0) > 0 && <span>↓{state.behind}</span>}
            </div>
          )}

          {files.length === 0 ? (
            <div className="rounded-[9px] border border-white/[0.06] bg-white/[0.02] px-2.5 py-2 text-[9.5px] leading-relaxed text-white/25">
              工作区是干净的。执行器改动文件后，这里会列出真实的 git 变更。
            </div>
          ) : (
            <div className="space-y-[3px]">
              {files.map((file) => {
                const active = selected === file.path;
                return (
                  <button
                    key={file.path}
                    type="button"
                    onClick={() => setSelected(active ? null : file.path)}
                    className={cn(
                      "flex w-full items-center gap-1.5 rounded-[7px] px-1.5 py-[5px] text-left transition",
                      active ? "bg-white/[0.07]" : "hover:bg-white/[0.04]",
                    )}
                  >
                    <span
                      className={cn(
                        "w-[9px] shrink-0 font-mono text-[9px]",
                        statusTone[file.status] ?? "text-white/35",
                      )}
                    >
                      {file.status}
                    </span>
                    <span className="min-w-0 flex-1 truncate font-mono text-[10px] text-white/55">
                      {file.path}
                    </span>
                    <span className="shrink-0 text-[9px] text-[#7fd4c1]">+{file.additions}</span>
                    <span className="shrink-0 text-[9px] text-[#f2a0a0]">−{file.deletions}</span>
                  </button>
                );
              })}
            </div>
          )}

          {selected && (
            <div className="rounded-[9px] border border-white/[0.06] bg-black/25">
              <div className="flex items-center gap-1.5 border-b border-white/[0.05] px-2 py-[5px]">
                <FileCode2 size={10} className="shrink-0 text-white/30" />
                <span className="min-w-0 flex-1 truncate font-mono text-[9px] text-white/40">
                  {selected}
                </span>
                <button
                  type="button"
                  onClick={() => setSelected(null)}
                  className="text-white/20 transition hover:text-white/60"
                >
                  <X size={10} />
                </button>
              </div>
              <div className="max-h-[320px] overflow-auto px-1.5 py-1">
                {diffLoading ? (
                  <div className="flex items-center gap-1.5 py-1 text-[9px] text-white/25">
                    <Loader2 size={10} className="animate-spin" />
                    读取 patch…
                  </div>
                ) : !diff || !diff.ok ? (
                  <div className="py-1 text-[9px] text-white/25">
                    {diff?.error ?? "读取 diff 失败"}
                  </div>
                ) : diff.patch ? (
                  <pre className="min-w-max font-mono text-[9.5px] leading-[1.6]">
                    {diff.patch.split("\n").map((line, index) => {
                      const added = line.startsWith("+") && !line.startsWith("+++");
                      const removed = line.startsWith("-") && !line.startsWith("---");
                      const hunk = line.startsWith("@@");
                      return (
                        <div
                          key={index}
                          className={cn(
                            "whitespace-pre rounded-[2px] px-1",
                            added && "bg-[#4bd6a8]/[0.08] text-[#8fe8ca]",
                            removed && "bg-[#ff8080]/[0.07] text-[#ffb2b2]",
                            hunk && "text-[#a7b9ff]",
                            !added && !removed && !hunk && "text-white/38",
                          )}
                        >
                          {line || " "}
                        </div>
                      );
                    })}
                  </pre>
                ) : (
                  <div className="py-1 text-[9px] text-white/25">
                    {diff.empty || "没有可显示的差异"}
                  </div>
                )}
                {diff?.truncated && (
                  <div className="pt-1 text-[9px] text-white/20">patch 过长，已截断显示。</div>
                )}
              </div>
            </div>
          )}
        </>
      ) : (
        <div className="rounded-[9px] border border-white/[0.06] bg-white/[0.02] px-2.5 py-2 text-[9.5px] leading-relaxed text-white/25">
          {repoNotice(state, loading)}
        </div>
      )}

      <div className="mt-3 flex items-center justify-between px-1 text-[9.5px] text-white/30">
        <span>会话内结构化变更</span>
        <span>{diffs.length} files</span>
      </div>
      {diffs.length === 0 ? (
        <div className="px-1 text-[9.5px] text-white/20">这一轮没有 diff 卡片</div>
      ) : (
        diffs.map((item, index) => (
          <div key={item.file + index} className="glass-card rounded-[9px] px-2 py-[7px]">
            <div className="flex items-center gap-1.5">
              <FileCode2 size={11} className="shrink-0 text-white/28" />
              <span className="min-w-0 flex-1 truncate font-mono text-[10px] text-white/55">
                {item.file}
              </span>
              <span className="text-[9px] text-[#7fd4c1]">+{item.additions}</span>
              <span className="text-[9px] text-[#f2a0a0]">−{item.deletions}</span>
            </div>
          </div>
        ))
      )}

      <div className="mt-3 flex items-center justify-between px-1 text-[9.5px] text-white/30">
        <span>工具调用</span>
        <span>{tools.length}</span>
      </div>
      {tools.length === 0 ? (
        <div className="px-1 text-[9.5px] text-white/20">暂无</div>
      ) : (
        tools.slice(-8).map((tool, index) => (
          <div
            key={index}
            className="flex items-center gap-1.5 px-1 py-[3px] text-[9.5px] text-white/35"
          >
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
