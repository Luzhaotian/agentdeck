import { Check, Copy, GitMerge, Loader2, Play, Trash2, X } from "lucide-react";
import { useState } from "react";
import type { Task, TaskStatus } from "../lib/daemon";
import { cn } from "../lib/cn";

const statusMeta: Record<TaskStatus, { label: string; dot: string; text: string }> = {
  queued: { label: "排队", dot: "bg-white/30", text: "text-white/40" },
  running: { label: "运行中", dot: "bg-[#e6c07b]", text: "text-[#f0d49b]" },
  done: { label: "完成", dot: "bg-[#7fd4c1]", text: "text-[#9fe3d3]" },
  failed: { label: "失败", dot: "bg-[#f2a0a0]", text: "text-[#f5b9b9]" },
  cancelled: { label: "已取消", dot: "bg-white/20", text: "text-white/32" },
};

type Props = {
  tasks: Task[];
  planning: boolean;
  autoApprove: boolean;
  busy: boolean;
  onDispatch: (goal: string) => void;
  onCancel: (id: string) => void;
  onMerge: (id: string) => void;
  onDiscard: (id: string) => void;
  onClear: () => void;
};

export function TasksTab({
  tasks,
  planning,
  autoApprove,
  busy,
  onDispatch,
  onCancel,
  onMerge,
  onDiscard,
  onClear,
}: Props) {
  const [goal, setGoal] = useState("");
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const finished = tasks.filter((task) =>
    ["done", "failed", "cancelled"].includes(task.status),
  ).length;

  const groups = new Map<string, Task[]>();
  for (const task of tasks) {
    const list = groups.get(task.goal) ?? [];
    list.push(task);
    groups.set(task.goal, list);
  }

  return (
    <div className="space-y-3">
      <div className="glass-card rounded-[11px] p-2.5">
        <div className="flex items-center gap-1.5 text-[10px] text-white/38">
          <Play size={11} className="text-[#9db4ff]" />
          任务编排
          <span className="ml-auto tabular-nums text-white/30">
            {tasks.length ? `${tasks.length} 个任务` : "还没有任务"}
          </span>
        </div>
        <textarea
          value={goal}
          onChange={(event) => setGoal(event.target.value)}
          rows={2}
          onKeyDown={(event) => {
            // ⌘↵ dispatches without reaching for the button; plain Enter keeps
            // the newline so a multi-line goal stays possible.
            if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
              event.preventDefault();
              if (!goal.trim() || busy || planning || !autoApprove) return;
              onDispatch(goal);
              setGoal("");
            }
          }}
          placeholder="写一个目标，例如：把设置页拆成供应商列表 + 表单两部分（⌘↵ 派发）"
          className="mt-2 w-full resize-none rounded-md border border-white/[0.07] bg-black/20 px-2 py-1.5 text-[10.5px] leading-[1.6] text-white/70 outline-none placeholder:text-white/20 focus:border-white/20"
        />
        <div className="mt-1.5 flex items-center gap-2">
          <button
            type="button"
            disabled={!goal.trim() || busy || planning || !autoApprove}
            onClick={() => {
              onDispatch(goal);
              setGoal("");
            }}
            className={cn(
              "flex items-center gap-1 rounded-md px-2 py-1 text-[10px] font-medium transition",
              !goal.trim() || busy || planning || !autoApprove
                ? "cursor-not-allowed bg-white/[0.04] text-white/25"
                : "bg-[#9db4ff]/[0.16] text-[#c3d0ff] hover:bg-[#9db4ff]/[0.24]",
            )}
          >
            {busy || planning ? <Loader2 size={10} className="animate-spin" /> : <Play size={10} />}
            {planning ? "规划中" : "拆解并派发"}
          </button>
          {finished > 0 && (
            <button
              type="button"
              onClick={onClear}
              className="flex items-center gap-1 rounded-md px-2 py-1 text-[10px] text-white/28 transition hover:bg-white/[0.05] hover:text-white/55"
            >
              <Trash2 size={10} />
              清空已结束
            </button>
          )}
        </div>
        {!autoApprove && (
          <p className="mt-1.5 text-[9.5px] leading-relaxed text-[#e6c07b]/70">
            编排在无人值守下执行命令，先在输入框工具栏打开「自动批准」。
          </p>
        )}
      </div>

      {[...groups.entries()].map(([groupGoal, list]) => (
        <div key={groupGoal} className="glass-card rounded-[11px] p-2.5">
          <p className="line-clamp-2 text-[10px] leading-relaxed text-white/45">{groupGoal}</p>
          <div className="mt-2 space-y-1.5">
            {list.map((task) => {
              const meta = statusMeta[task.status];
              const expanded = open[task.id] ?? false;
              return (
                <div
                  key={task.id}
                  className="rounded-md border border-white/[0.05] bg-white/[0.015]"
                >
                  <button
                    type="button"
                    onClick={() => setOpen((prev) => ({ ...prev, [task.id]: !expanded }))}
                    className="flex w-full items-center gap-1.5 px-2 py-1.5 text-left"
                  >
                    <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", meta.dot)} />
                    <span className="min-w-0 flex-1 truncate text-[10.5px] text-white/70">
                      {task.title}
                    </span>
                    {task.merged && (
                      <span className="shrink-0 rounded bg-[#7fd4c1]/[0.12] px-1 text-[8.5px] text-[#9fe3d3]">
                        已合并
                      </span>
                    )}
                    <span className={cn("shrink-0 text-[9px]", meta.text)}>{meta.label}</span>
                  </button>

                  <div className="flex items-center gap-1 px-2 pb-1.5 text-[9px] text-white/28">
                    <span className="truncate">{task.agent ?? "未分配"}</span>
                    {task.worktree && (
                      <span className="ml-auto flex items-center gap-1">
                        <code className="max-w-[120px] truncate" title={task.worktree.path}>
                          {task.worktree.branch}
                        </code>
                        <button
                          type="button"
                          title="复制工作树路径"
                          onClick={() =>
                            void navigator.clipboard.writeText(task.worktree?.path ?? "")
                          }
                          className="rounded p-0.5 hover:bg-white/[0.07] hover:text-white/60"
                        >
                          <Copy size={9} />
                        </button>
                      </span>
                    )}
                  </div>

                  {(task.status === "queued" || task.status === "running") && (
                    <div className="flex justify-end px-2 pb-1.5">
                      <button
                        type="button"
                        onClick={() => onCancel(task.id)}
                        className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[9px] text-white/35 hover:bg-white/[0.06] hover:text-white/70"
                      >
                        <X size={9} />
                        取消
                      </button>
                    </div>
                  )}

                  {(task.status === "failed" || task.status === "cancelled") && task.worktree && (
                    <div className="flex justify-end px-2 pb-1.5">
                      <button
                        type="button"
                        onClick={() => onDiscard(task.id)}
                        className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[9px] text-white/35 hover:bg-white/[0.06] hover:text-white/70"
                      >
                        <Trash2 size={9} />
                        清理工作树
                      </button>
                    </div>
                  )}

                  {task.status === "done" && !task.merged && (
                    <div className="flex justify-end px-2 pb-1.5">
                      <button
                        type="button"
                        onClick={() => onMerge(task.id)}
                        className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[9px] text-[#9fe3d3] hover:bg-[#7fd4c1]/[0.12]"
                      >
                        <GitMerge size={9} />
                        合并回主干
                      </button>
                    </div>
                  )}

                  {expanded && (
                    <div className="border-t border-white/[0.05] px-2 py-1.5">
                      <p className="whitespace-pre-wrap text-[9.5px] leading-relaxed text-white/45">
                        {task.detail}
                      </p>
                      {task.result && (
                        <p className="mt-1.5 whitespace-pre-wrap border-t border-white/[0.05] pt-1.5 text-[9.5px] leading-relaxed text-white/55">
                          {task.result.slice(0, 1200)}
                        </p>
                      )}
                      {task.error && (
                        <p className="mt-1.5 whitespace-pre-wrap text-[9.5px] leading-relaxed text-[#f5b9b9]/80">
                          {task.error}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      ))}

      {tasks.length > 0 && finished === tasks.length && (
        <p className="flex items-center gap-1 px-1 text-[9.5px] text-white/25">
          <Check size={10} />
          全部任务都结束了。合并会把对应分支并回当前工作区。
        </p>
      )}
    </div>
  );
}
