import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DaemonClient, makeRepo, removeRepo, sh, startDaemon } from "./helpers";

const ROOT = join(import.meta.dir, "..");
const CLAUDE_MOCK = join(ROOT, "scripts/mock-claude");
const FAILING_MOCK = join(ROOT, "tests/mocks/failing-agent.ts");

/** Points every probe at a mock, so a task never reaches a real CLI. */
function mockEnv(data: string, mock: string, extra: Record<string, string> = {}) {
  return {
    AGENTD_DATA: data,
    AGENTD_BIN_CLAUDE: mock,
    AGENTD_BIN_CODEX: mock,
    AGENTD_BIN_CURSOR: mock,
    AGENTD_BIN_QODER: mock,
    AGENTD_BIN_OPENCODE: mock,
    ...extra,
  };
}

function waitForTasks(
  client: DaemonClient,
  done: (tasks: any[]) => boolean,
  timeout = 40_000,
): Promise<any[]> {
  return client
    .collect(
      "tasks",
      (all) => {
        const last = all[all.length - 1];
        return Boolean(last) && done(last.tasks);
      },
      timeout,
    )
    .then((all) => all[all.length - 1].tasks);
}

const finished = (tasks: any[]) =>
  tasks.length > 0 && tasks.every((task) => ["done", "failed", "cancelled"].includes(task.status));

describe("task orchestration over websocket", () => {
  test("plans, dispatches, merges and discards", async () => {
    const repo = makeRepo();
    const data = mkdtempSync(join(tmpdir(), "agentdeck-data-"));
    const daemon = await startDaemon({
      cwd: repo,
      env: mockEnv(data, CLAUDE_MOCK, { AGENTD_MAX_PARALLEL: "2" }),
    });
    const client = await DaemonClient.open(daemon);
    try {
      client.send({ type: "tasks" });
      expect((await client.next("tasks")).tasks).toHaveLength(0);

      client.send({ type: "orchestrate", goal: "把入口读一遍" });
      const refused = await client.next("orchestrate-result");
      expect(refused.ok).toBe(false);
      expect(refused.error).toContain("自动批准");

      client.send({ type: "orchestrate", goal: "把入口读一遍", autoApprove: true });
      const accepted = await client.next("orchestrate-result");
      expect(accepted.ok).toBe(true);

      const tasks = await waitForTasks(client, finished);
      expect(tasks.length).toBe(3);
      for (const task of tasks) {
        expect(task.status).toBe("done");
        expect(task.result).toContain("mock 执行完成");
        expect(task.worktree?.path && existsSync(task.worktree.path)).toBe(true);
        expect(task.worktree.branch).toMatch(/^agentdeck\/run-/);
      }
      expect(new Set(tasks.map((task) => task.agent)).size).toBeGreaterThan(0);
      // Two tasks may share an agent, but no agent runs two at once by default.
      expect(tasks.every((task) => task.agent !== null)).toBe(true);

      // A dirty main checkout is refused instead of half-merging.
      writeFileSync(join(repo, "pending.txt"), "uncommitted\n");
      client.send({ type: "task-merge", id: tasks[0].id });
      const blocked = await client.next("task-merge-result");
      expect(blocked.ok).toBe(false);
      expect(blocked.error).toContain("未提交改动");
      sh("rm pending.txt", repo);

      client.send({ type: "task-merge", id: tasks[0].id });
      const merged = await client.next("task-merge-result");
      expect(merged.ok).toBe(true);
      const afterMerge = merged.tasks.find((task: any) => task.id === tasks[0].id);
      expect(afterMerge.merged).toBe(true);
      expect(afterMerge.worktree).toBeUndefined();
      expect(sh("git branch --list 'agentdeck/*'", repo)).not.toContain(tasks[0].worktree.branch);

      client.send({ type: "task-merge", id: "nope" });
      const unknown = await client.next("task-merge-result");
      expect(unknown.ok).toBe(false);

      client.send({ type: "task-discard", id: tasks[1].id });
      const discarded = await client.next("task-discard-result");
      expect(discarded.ok).toBe(true);
      expect(existsSync(tasks[1].worktree.path)).toBe(false);

      client.send({ type: "tasks-clear" });
      const cleared = await client.next("tasks", {
        predicate: (message) => message.tasks.length === 0,
      });
      expect(cleared.tasks).toHaveLength(0);
    } finally {
      client.close();
      await daemon.stop();
      removeRepo(repo);
      rmSync(data, { recursive: true, force: true });
    }
  }, 90_000);

  test("keeps the worktree of a failed task until it is discarded", async () => {
    const repo = makeRepo();
    const data = mkdtempSync(join(tmpdir(), "agentdeck-data-"));
    const daemon = await startDaemon({ cwd: repo, env: mockEnv(data, FAILING_MOCK) });
    const client = await DaemonClient.open(daemon);
    try {
      client.send({ type: "tasks" });
      await client.next("tasks");

      client.send({ type: "orchestrate", goal: "注定失败的目标", autoApprove: true });
      expect((await client.next("orchestrate-result")).ok).toBe(true);

      const tasks = await waitForTasks(client, finished);
      expect(tasks.length).toBe(2);
      for (const task of tasks) {
        expect(task.status).toBe("failed");
        expect(task.error).toContain("模拟执行失败");
        expect(existsSync(task.worktree.path)).toBe(true);
      }

      client.send({ type: "task-merge", id: tasks[0].id });
      const mergeFailed = await client.next("task-merge-result");
      expect(mergeFailed.ok).toBe(false);

      client.send({ type: "task-discard", id: tasks[0].id });
      const discarded = await client.next("task-discard-result");
      expect(discarded.ok).toBe(true);
      expect(existsSync(tasks[0].worktree.path)).toBe(false);
    } finally {
      client.close();
      await daemon.stop();
      removeRepo(repo);
      rmSync(data, { recursive: true, force: true });
    }
  }, 90_000);
});
