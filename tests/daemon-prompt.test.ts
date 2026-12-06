import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DaemonClient, makeRepo, removeRepo, startDaemon, type DaemonHandle } from "./helpers";

const ROOT = join(import.meta.dir, "..");
const MOCK_CLAUDE = join(ROOT, "scripts", "mock-claude");

let daemon: DaemonHandle;
let slow: DaemonHandle;
let repo: string;

beforeAll(async () => {
  repo = makeRepo();
  daemon = await startDaemon({ cwd: repo, env: { AGENTD_BIN_CLAUDE: MOCK_CLAUDE } });
  slow = await startDaemon({
    cwd: repo,
    env: { AGENTD_BIN_CLAUDE: MOCK_CLAUDE, MOCK_SLEEP_MS: "1200" },
  });
}, 40_000);

afterAll(async () => {
  await daemon?.stop();
  await slow?.stop();
  removeRepo(repo);
});

/** Writes a fake CLI that prints the given stdout/stderr and exits with a code. */
function fakeBin(name: string, stdout: string, stderr: string, code: number) {
  const dir = mkdtempSync(join(tmpdir(), "agentdeck-bin-"));
  const path = join(dir, name);
  const script = [
    "#!/bin/sh",
    stdout ? "printf '%s\\n' " + JSON.stringify(stdout) : "",
    stderr ? "printf '%s\\n' " + JSON.stringify(stderr) + " >&2" : "",
    "exit " + code,
    "",
  ]
    .filter(Boolean)
    .join("\n");
  writeFileSync(path, script);
  chmodSync(path, 0o755);
  return path;
}

describe("CLI turns", () => {
  test("streams a turn and settles it with done", async () => {
    const client = await DaemonClient.open(daemon);
    await client.next("ready");
    client.send({ type: "prompt", agent: "claude", text: "只回复收到", session: "s1" });

    const started = await client.next("started");
    expect(started.agent).toBe("Claude Code");
    expect(started.cwd).toBe(repo);

    const meta = await client.next("meta");
    expect(meta.model).toBe("mock-plan-model");
    // macOS reports /private/var where tmpdir() says /var.
    expect(realpathSync(meta.cwd)).toBe(realpathSync(repo));

    const chunks = await client.collect("chunk", (all) =>
      all
        .map((c) => c.text)
        .join("")
        .includes("mock 执行完成"),
    );
    expect(chunks.map((c) => c.text).join("")).toContain("mock 执行完成");
    expect(await client.next("done")).toBeDefined();
    client.close();
  }, 20_000);

  test("runs in the session worktree when one is pinned", async () => {
    const worktree = mkdtempSync(join(tmpdir(), "agentdeck-wt-"));
    const client = await DaemonClient.open(daemon);
    await client.next("ready");
    client.send({ type: "prompt", agent: "claude", text: "在哪", worktree });
    expect((await client.next("started")).cwd).toBe(worktree);
    expect(realpathSync((await client.next("meta")).cwd)).toBe(realpathSync(worktree));
    await client.collect("chunk", () => true);
    client.close();
  }, 20_000);

  test("rejects a second turn on the same socket", async () => {
    const client = await DaemonClient.open(slow);
    await client.next("ready");
    client.send({ type: "prompt", agent: "claude", text: "第一条" });
    await client.next("started");
    client.send({ type: "prompt", agent: "claude", text: "第二条" });
    expect((await client.next("error")).message).toContain("已经有一个任务在运行");
    client.send({ type: "cancel" });
    await client.next("done");
    client.close();
  }, 20_000);

  test("cancel settles immediately and the killed turn emits nothing more", async () => {
    const client = await DaemonClient.open(slow);
    await client.next("ready");
    client.send({ type: "prompt", agent: "claude", text: "长任务" });
    await client.next("started");
    const startedAt = Date.now();
    client.send({ type: "cancel" });
    expect(await client.next("done")).toMatchObject({ cancelled: true });
    expect(Date.now() - startedAt).toBeLessThan(2000);

    // The mock would have answered after 1.2s; the killed child must not.
    await Bun.sleep(1600);
    client.send({ type: "load" });
    expect(await client.next("state")).toBeDefined();
    client.close();
  }, 20_000);

  test("unknown executors fail with a readable error", async () => {
    const client = await DaemonClient.open(daemon);
    await client.next("ready");
    client.send({ type: "prompt", agent: "nope", text: "hi" });
    expect((await client.next("error")).message).toContain("未知执行器");
    client.close();
  }, 20_000);

  test("a 401 from the CLI becomes an actionable login hint", async () => {
    const bin = fakeBin("codex", "", "Error: 401 Unauthorized", 1);
    const isolated = await startDaemon({ cwd: repo, env: { AGENTD_BIN_CODEX: bin } });
    const client = await DaemonClient.open(isolated);
    await client.next("ready");
    client.send({ type: "prompt", agent: "codex", text: "hi" });
    const error = await client.next("error");
    expect(error.message).toContain("401");
    expect(error.message).toContain("codex login");
    client.close();
    await isolated.stop();
  }, 30_000);

  test("the codex stdin notice is filtered out of the error", async () => {
    const bin = fakeBin("codex", "", "Reading additional input from stdin...", 1);
    const isolated = await startDaemon({ cwd: repo, env: { AGENTD_BIN_CODEX: bin } });
    const client = await DaemonClient.open(isolated);
    await client.next("ready");
    client.send({ type: "prompt", agent: "codex", text: "hi" });
    const error = await client.next("error");
    expect(error.message).not.toContain("Reading additional input");
    expect(error.message).toBe("执行器没有返回文本");
    client.close();
    await isolated.stop();
  }, 30_000);
});
