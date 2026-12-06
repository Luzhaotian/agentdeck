// Task-level orchestration: a goal is split by a planner agent, then the
// resulting tasks are dispatched across the agents this machine actually has.
//
// The scheduler owns no process knowledge. Everything that touches a CLI
// (planning prompt, argv, worktree, cancellation) is injected by index.ts, so
// the queue can be tested with fakes and the daemon keeps a single place that
// knows how to spawn.

export type AgentRef = { id: string; label: string };

export type TaskStatus = "queued" | "running" | "done" | "failed" | "cancelled";

export type Task = {
  id: string;
  goal: string;
  title: string;
  detail: string;
  agent: string | null;
  status: TaskStatus;
  worktree?: { path: string; branch: string };
  result?: string;
  error?: string;
  /** Set once the task branch has been merged back into the workspace. */
  merged?: boolean;
  createdAt: number;
  startedAt?: number;
  endedAt?: number;
};

export type PlanItem = { title: string; detail: string };

export type OrchestratorDeps = {
  /** Agents that can take work right now (installed and authenticated). */
  agents: () => Promise<AgentRef[]>;
  /** Ask a planner agent to split a goal. Throws when planning is impossible. */
  plan: (goal: string) => Promise<PlanItem[]>;
  /** Run one task to completion; the signal aborts it. */
  run: (
    task: Task,
    agent: AgentRef,
    signal: AbortSignal,
  ) => Promise<{ text: string; error?: string | null }>;
  /** Called after every state change so the daemon can persist and broadcast. */
  onChange: () => void;
};

const MAX_TASKS = 6;

export class Orchestrator {
  tasks: Task[] = [];
  planning = false;
  private readonly controllers = new Map<string, AbortController>();
  private readonly running = new Map<string, string>(); // task id -> agent id
  private readonly maxParallel: number;
  private readonly perAgent: number;

  constructor(private readonly deps: OrchestratorDeps) {
    this.maxParallel = Math.max(1, Number(process.env.AGENTD_MAX_PARALLEL) || 2);
    this.perAgent = Math.max(1, Number(process.env.AGENTD_AGENT_PARALLEL) || 1);
  }

  /** Rehydrate after a restart. Nothing can still be running, so retry it. */
  load(tasks: Task[]) {
    this.tasks = tasks.map((task) =>
      task.status === "running" ? { ...task, status: "queued" as const, agent: null } : task,
    );
  }

  list(): Task[] {
    return this.tasks;
  }

  /** Let a caller that changed a task in place (e.g. marked it merged) persist it. */
  touch() {
    this.deps.onChange();
  }

  async start(
    goal: string,
    options: { autoApprove: boolean },
  ): Promise<{ ok: boolean; error?: string }> {
    const trimmed = goal.trim();
    if (!trimmed) return { ok: false, error: "目标不能是空的" };
    if (!options.autoApprove) {
      return {
        ok: false,
        error: "无人值守的编排会直接执行命令，先在工具栏开启「自动批准」，再发起编排。",
      };
    }
    if (this.planning) return { ok: false, error: "上一轮规划还没结束" };

    this.planning = true;
    this.deps.onChange();
    const goalId = `goal-${Date.now().toString(36)}`;
    let items: PlanItem[] = [];
    let planError = "";
    try {
      items = await this.deps.plan(trimmed);
    } catch (error) {
      planError = error instanceof Error ? error.message : String(error);
    }
    this.planning = false;

    // A planner that fails (not logged in, no JSON) must not swallow the goal:
    // fall back to a single task with the goal as its instruction.
    if (!items.length) {
      items = [{ title: trimmed.slice(0, 40), detail: trimmed }];
    }
    if (planError) {
      items = items.map((item) => ({
        ...item,
        detail: `${item.detail}\n\n（规划器未能给出计划：${planError}。按单一任务执行）`,
      }));
    }

    const now = Date.now();
    const created: Task[] = items.slice(0, MAX_TASKS).map((item, index) => ({
      id: `${goalId}-${index + 1}`,
      goal: trimmed,
      title: item.title,
      detail: item.detail,
      agent: null,
      status: "queued" as const,
      createdAt: now,
    }));
    this.tasks.push(...created);
    this.deps.onChange();
    void this.tick();
    return { ok: true };
  }

  /** Assign and start as many queued tasks as the limits allow. */
  async tick(): Promise<void> {
    if (this.running.size >= this.maxParallel) return;
    const queued = this.tasks.filter((task) => task.status === "queued");
    if (!queued.length) return;

    let agents: AgentRef[] = [];
    try {
      agents = await this.deps.agents();
    } catch {
      agents = [];
    }
    if (!agents.length) return; // stays queued; the next tick retries

    const load = new Map<string, number>();
    for (const agentId of this.running.values()) {
      load.set(agentId, (load.get(agentId) ?? 0) + 1);
    }

    for (const task of queued) {
      if (this.running.size >= this.maxParallel) break;
      // Least loaded first, then declared order, so work spreads out instead
      // of piling onto whichever agent is first in the list.
      const free = agents
        .filter((agent) => (load.get(agent.id) ?? 0) < this.perAgent)
        .sort((a, b) => (load.get(a.id) ?? 0) - (load.get(b.id) ?? 0));
      if (!free.length) break;
      const agent = free[0];
      this.dispatch(task, agent);
      load.set(agent.id, (load.get(agent.id) ?? 0) + 1);
    }
  }

  private dispatch(task: Task, agent: AgentRef) {
    const controller = new AbortController();
    this.controllers.set(task.id, controller);
    this.running.set(task.id, agent.id);
    task.agent = agent.id;
    task.status = "running";
    task.startedAt = Date.now();
    this.deps.onChange();

    void this.deps
      .run(task, agent, controller.signal)
      .then((result) => {
        if (task.status === "cancelled") return;
        if (result.error) {
          task.status = "failed";
          task.error = result.error;
        } else {
          task.status = "done";
          task.result = result.text.slice(0, 8000);
        }
      })
      .catch((error) => {
        if (task.status === "cancelled") return;
        task.status = "failed";
        task.error = error instanceof Error ? error.message : String(error);
      })
      .finally(() => {
        this.controllers.delete(task.id);
        this.running.delete(task.id);
        task.endedAt = Date.now();
        this.deps.onChange();
        void this.tick();
      });
  }

  cancel(id: string): { ok: boolean; error?: string } {
    const task = this.tasks.find((item) => item.id === id);
    if (!task) return { ok: false, error: "没有这个任务" };
    if (task.status === "done" || task.status === "failed" || task.status === "cancelled") {
      return { ok: false, error: "这个任务已经结束了" };
    }
    task.status = "cancelled";
    task.endedAt = Date.now();
    this.controllers.get(id)?.abort();
    this.deps.onChange();
    return { ok: true };
  }

  clear(): { removed: number } {
    const keep = this.tasks.filter((task) => task.status === "running" || task.status === "queued");
    const removed = this.tasks.length - keep.length;
    this.tasks = keep;
    this.deps.onChange();
    return { removed };
  }
}

/**
 * Read a plan out of whatever the planner said. Models wrap JSON in prose or
 * fences all the time, so take the outermost array and validate every item.
 */
export function parsePlan(text: string): PlanItem[] {
  const start = text.indexOf("[");
  const end = text.lastIndexOf("]");
  if (start < 0 || end <= start) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.slice(start, end + 1));
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const items: PlanItem[] = [];
  for (const entry of parsed) {
    if (!entry || typeof entry !== "object") continue;
    const title = String((entry as { title?: unknown }).title ?? "").trim();
    const detail = String((entry as { detail?: unknown }).detail ?? "").trim();
    if (!title || !detail) continue;
    items.push({ title: title.slice(0, 80), detail });
  }
  return items.slice(0, MAX_TASKS);
}
