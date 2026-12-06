import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  Orchestrator,
  parsePlan,
  type AgentRef,
  type PlanItem,
  type Task,
} from "../daemon/src/orchestrator";

describe("parsePlan", () => {
  test("reads a fenced JSON array out of prose", () => {
    const text =
      '好的，计划如下：\n\n\`\`\`json\n[{"title":"读入口","detail":"先读 src/main.ts"},{"title":"补测试","detail":"加一个单测"}]\n\`\`\`\n就这样。';
    expect(parsePlan(text)).toEqual([
      { title: "读入口", detail: "先读 src/main.ts" },
      { title: "补测试", detail: "加一个单测" },
    ]);
  });

  test("skips entries without a title or detail", () => {
    const text =
      '[{"title":"有标题"},{"detail":"只有详情"},{"title":"  ","detail":"x"},{"title":"ok","detail":"fine"}]';
    expect(parsePlan(text)).toEqual([{ title: "ok", detail: "fine" }]);
  });

  test("truncates the title and caps the plan at six tasks", () => {
    const items = Array.from({ length: 9 }, (_, index) => ({
      title: "任务" + index + "x".repeat(100),
      detail: "detail " + index,
    }));
    const parsed = parsePlan(JSON.stringify(items));
    expect(parsed).toHaveLength(6);
    expect(parsed[0].title.length).toBe(80);
  });

  test("returns nothing for prose that has no array", () => {
    expect(parsePlan("我先看看代码，然后给你一个方案。")).toEqual([]);
    expect(parsePlan("[not json]")).toEqual([]);
    expect(parsePlan('{"title":"object"}')).toEqual([]);
  });
});

type Harness = {
  orchestrator: Orchestrator;
  runs: { task: Task; agent: AgentRef; signal: AbortSignal }[];
  finish: (id: string, text?: string, error?: string) => void;
  failPlan: (message: string) => void;
  planCalls: string[];
  changes: number;
};

function harness(
  options: {
    plan?: PlanItem[];
    agents?: AgentRef[];
    maxParallel?: string;
    perAgent?: string;
  } = {},
): Harness {
  if (options.maxParallel) process.env.AGENTD_MAX_PARALLEL = options.maxParallel;
  if (options.perAgent) process.env.AGENTD_AGENT_PARALLEL = options.perAgent;
  const runs: Harness["runs"] = [];
  const settlers = new Map<string, (result: { text: string; error?: string | null }) => void>();
  const planCalls: string[] = [];
  let planError = "";
  let changes = 0;
  const orchestrator = new Orchestrator({
    agents: async () => options.agents ?? [{ id: "claude", label: "Claude Code" }],
    plan: async (goal) => {
      planCalls.push(goal);
      if (planError) throw new Error(planError);
      return (
        options.plan ?? [
          { title: "t1", detail: "d1" },
          { title: "t2", detail: "d2" },
        ]
      );
    },
    run: (task, agent, signal) =>
      new Promise((resolve) => {
        runs.push({ task, agent, signal });
        settlers.set(task.id, resolve);
      }),
    onChange: () => {
      changes += 1;
    },
  });
  return {
    orchestrator,
    runs,
    planCalls,
    get changes() {
      return changes;
    },
    finish(id, text = "done", error) {
      settlers.get(id)?.({ text, error });
      settlers.delete(id);
    },
    failPlan(message) {
      planError = message;
    },
  } as Harness;
}

const settle = () => Bun.sleep(30);

describe("Orchestrator", () => {
  beforeEach(() => {
    delete process.env.AGENTD_MAX_PARALLEL;
    delete process.env.AGENTD_AGENT_PARALLEL;
  });
  afterEach(() => {
    delete process.env.AGENTD_MAX_PARALLEL;
    delete process.env.AGENTD_AGENT_PARALLEL;
  });

  test("refuses an empty goal and a run without explicit approval", async () => {
    const h = harness();
    expect(await h.orchestrator.start("   ", { autoApprove: true })).toEqual({
      ok: false,
      error: "目标不能是空的",
    });
    const refused = await h.orchestrator.start("做点事", { autoApprove: false });
    expect(refused.ok).toBe(false);
    expect(refused.error).toContain("自动批准");
    expect(h.orchestrator.list()).toHaveLength(0);
  });

  test("turns a plan into queued tasks and dispatches them", async () => {
    const h = harness();
    expect(await h.orchestrator.start("重构登录", { autoApprove: true })).toEqual({ ok: true });
    const tasks = h.orchestrator.list();
    expect(tasks.map((task) => task.title)).toEqual(["t1", "t2"]);
    expect(tasks.every((task) => task.goal === "重构登录")).toBe(true);
    expect(tasks[0].id.startsWith("goal-")).toBe(true);

    await settle();
    // One agent, one task at a time: the second one waits for the first.
    expect(h.runs).toHaveLength(1);
    expect(h.orchestrator.list()[1].status).toBe("queued");

    h.finish(h.orchestrator.list()[0].id, "结果文本");
    await settle();
    const done = h.orchestrator.list()[0];
    expect(done.status).toBe("done");
    expect(done.result).toBe("结果文本");
    expect(done.endedAt).toBeGreaterThan(0);
    expect(h.runs).toHaveLength(2);
    h.finish(h.orchestrator.list()[1].id);
  });

  test("falls back to one task when the planner throws", async () => {
    const h = harness();
    h.failPlan("planner 没登录");
    await h.orchestrator.start("修一个 bug", { autoApprove: true });
    const tasks = h.orchestrator.list();
    expect(tasks).toHaveLength(1);
    expect(tasks[0].title).toBe("修一个 bug");
    expect(tasks[0].detail).toContain("planner 没登录");
    expect(tasks[0].detail).toContain("按单一任务执行");
  });

  test("records a failed run with its error", async () => {
    const h = harness();
    await h.orchestrator.start("做点事", { autoApprove: true });
    await settle();
    const id = h.orchestrator.list()[0].id;
    h.finish(id, "", "命令退出码 1");
    await settle();
    expect(h.orchestrator.list()[0].status).toBe("failed");
    expect(h.orchestrator.list()[0].error).toBe("命令退出码 1");
  });

  test("spreads work across agents and respects the parallel limits", async () => {
    const h = harness({
      agents: [
        { id: "a", label: "A" },
        { id: "b", label: "B" },
      ],
      maxParallel: "2",
      perAgent: "1",
      plan: [
        { title: "one", detail: "1" },
        { title: "two", detail: "2" },
        { title: "three", detail: "3" },
      ],
    });
    await h.orchestrator.start("三件事", { autoApprove: true });
    await settle();
    expect(h.runs.map((run) => run.agent.id)).toEqual(["a", "b"]);
    expect(h.orchestrator.list().filter((task) => task.status === "running")).toHaveLength(2);
    expect(h.orchestrator.list().filter((task) => task.status === "queued")).toHaveLength(1);

    h.finish(h.orchestrator.list()[0].id);
    await settle();
    expect(h.runs).toHaveLength(3);
    expect(h.runs[2].agent.id).toBe("a");
    expect(h.orchestrator.list().filter((task) => task.status === "queued")).toHaveLength(0);
  });

  test("leaves tasks queued when no agent is available, then retries", async () => {
    const h = harness({ agents: [] });
    await h.orchestrator.start("做事", { autoApprove: true });
    await settle();
    expect(h.runs).toHaveLength(0);
    expect(h.orchestrator.list().every((task) => task.status === "queued")).toBe(true);
  });

  test("cancel aborts the run and keeps it cancelled when the run settles", async () => {
    const h = harness();
    await h.orchestrator.start("做事", { autoApprove: true });
    await settle();
    const id = h.orchestrator.list()[0].id;
    expect(h.runs[0].signal.aborted).toBe(false);
    expect(h.orchestrator.cancel(id)).toEqual({ ok: true });
    expect(h.runs[0].signal.aborted).toBe(true);
    h.finish(id, "迟到的结果");
    await settle();
    expect(h.orchestrator.list()[0].status).toBe("cancelled");
    expect(h.orchestrator.list()[0].result).toBeUndefined();
    expect(h.orchestrator.cancel(id).ok).toBe(false);
  });

  test("unknown and finished tasks cannot be cancelled", async () => {
    const h = harness();
    expect(h.orchestrator.cancel("goal-x-1").ok).toBe(false);
    await h.orchestrator.start("做事", { autoApprove: true });
    await settle();
    const id = h.orchestrator.list()[0].id;
    h.finish(id);
    await settle();
    expect(h.orchestrator.cancel(id)).toEqual({ ok: false, error: "这个任务已经结束了" });
  });

  test("load retries anything that was running and keeps history", () => {
    const h = harness();
    h.orchestrator.load([
      {
        id: "old-1",
        goal: "g",
        title: "跑了一半",
        detail: "d",
        agent: "claude",
        status: "running",
        createdAt: 1,
      },
      {
        id: "old-2",
        goal: "g",
        title: "已结束",
        detail: "d",
        agent: "codex",
        status: "done",
        createdAt: 2,
      },
    ]);
    const [running, done] = h.orchestrator.list();
    expect(running.status).toBe("queued");
    expect(running.agent).toBeNull();
    expect(done.status).toBe("done");
    expect(done.agent).toBe("codex");
  });

  test("clear removes finished tasks but keeps live ones", async () => {
    const h = harness();
    await h.orchestrator.start("做事", { autoApprove: true });
    await settle();
    const id = h.orchestrator.list()[0].id;
    h.finish(id);
    await settle();
    h.finish(h.orchestrator.list()[1].id);
    await settle();
    expect(h.orchestrator.clear()).toEqual({ removed: 2 });
    expect(h.orchestrator.list()).toHaveLength(0);
  });
});
