import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { DaemonClient, makeRepo, removeRepo, sh, startDaemon, type DaemonHandle } from "./helpers";

let daemon: DaemonHandle;
let repo: string;

beforeAll(async () => {
  repo = makeRepo();
  writeFileSync(join(repo, "app.ts"), "const a = 1;\n");
  sh("git add app.ts && git -c user.name=Test -c user.email=t@e commit -q -m add", repo);
  writeFileSync(join(repo, "app.ts"), "const a = 1;\nconst b = 2;\n");
  writeFileSync(join(repo, "new.txt"), "hello\nworld\n");
  daemon = await startDaemon({ cwd: repo });
});

afterAll(async () => {
  await daemon?.stop();
  removeRepo(repo);
});

const open = () => DaemonClient.open(daemon);

describe("daemon basics", () => {
  test("greets a fresh socket with the version and db flag", async () => {
    const client = await open();
    const ready = await client.next("ready");
    expect(ready.version).toBeString();
    expect(ready.db).toBe(true);
    client.close();
  });

  test("answers ping", async () => {
    const client = await open();
    await client.next("ready");
    client.send({ type: "ping" });
    const pong = await client.next("pong");
    expect(pong.at).toBeNumber();
    client.close();
  });

  test("refuses a socket without the launch token", async () => {
    const bad = new WebSocket("ws://127.0.0.1:" + daemon.port + "/");
    const outcome = await new Promise<string>((resolve) => {
      bad.onopen = () => resolve("open");
      bad.onerror = () => resolve("error");
      bad.onclose = () => resolve("close");
    });
    expect(outcome).not.toBe("open");
  });

  test("guards the HTTP surface with the token", async () => {
    const health = await fetch(daemon.base + "/health");
    expect(health.status).toBe(200);
    expect((await health.json()).ok).toBe(true);

    const blocked = await fetch(daemon.base + "/state");
    expect(blocked.status).toBe(401);

    const allowed = await fetch(daemon.base + "/state?token=" + daemon.token);
    expect(allowed.status).toBe(200);
  });

  test("round-trips the UI snapshot", async () => {
    const client = await open();
    await client.next("ready");
    client.send({ type: "load" });
    const empty = await client.next("state");
    expect(empty.snapshot).toBeNull();

    const snapshot = {
      sessions: [
        {
          id: "s1",
          title: "演示",
          agent: "claude",
          model: "m",
          preview: "",
          time: "刚刚",
          state: "idle",
          handoffs: [],
        },
      ],
      messages: { s1: [] },
      activeId: "s1",
    };
    client.send({ type: "save", ...snapshot });
    expect((await client.next("saved")).ok).toBe(true);

    client.send({ type: "load" });
    const loaded = await client.next("state");
    expect(loaded.snapshot.sessions[0].title).toBe("演示");
    expect(loaded.snapshot.activeId).toBe("s1");
    client.close();
  });

  test("the snapshot survives a daemon restart, including the open session", async () => {
    const client = await open();
    await client.next("ready");
    client.send({
      type: "save",
      sessions: [{ id: "keep" }, { id: "other" }],
      messages: {},
      activeId: "other",
    });
    await client.next("saved");
    client.close();

    // The per-database lock means a restart really is stop-then-start, which is
    // also how the window's watchdog behaves after a dev rebuild.
    await daemon.stop({ keepData: true });
    const restarted = await startDaemon({ cwd: repo, dbPath: daemon.dbPath });
    const second = await DaemonClient.open(restarted);
    await second.next("ready");
    second.send({ type: "load" });
    const loaded = await second.next("state");
    expect(loaded.snapshot.sessions.map((session: any) => session.id)).toEqual(["keep", "other"]);
    expect(loaded.snapshot.activeId).toBe("other");
    second.close();
    daemon = restarted;
  });

  test("reports the executors and the environment", async () => {
    const client = await open();
    await client.next("ready");
    client.send({ type: "agents" });
    const agents = await client.next("agents", { timeout: 30_000 });
    expect(Array.isArray(agents.agents)).toBe(true);
    expect(agents.env.workspace).toBe(repo);
    expect(agents.env.workspaceName).toBe(repo.split("/").pop());
    for (const agent of agents.agents) {
      expect(agent).toHaveProperty("id");
      expect(agent).toHaveProperty("found");
      expect(agent).toHaveProperty("wired");
    }
    expect(Array.isArray(agents.providers)).toBe(true);
    client.close();
  });

  test("reads the working tree: modified and untracked files, with line counts", async () => {
    const client = await open();
    await client.next("ready");
    client.send({ type: "git" });
    const state = (await client.next("git-state")).state;
    expect(state.repo).toBe(true);
    expect(state.branch).toBe("main");
    const byPath = Object.fromEntries(state.files.map((file: any) => [file.path, file]));
    expect(byPath["app.ts"]).toMatchObject({ status: "M", additions: 1, deletions: 0 });
    expect(byPath["new.txt"]).toMatchObject({ status: "A", additions: 2, deletions: 0 });
    client.close();
  });

  test("returns a real unified patch per file and rejects a missing path", async () => {
    const client = await open();
    await client.next("ready");
    client.send({ type: "git-diff", path: "app.ts" });
    const patch = (await client.next("git-diff")).diff;
    expect(patch.ok).toBe(true);
    expect(patch.patch).toContain("diff --git a/app.ts b/app.ts");
    expect(patch.patch).toContain("+const b = 2;");

    client.send({ type: "git-diff" });
    expect((await client.next("git-diff")).diff.ok).toBe(false);
    client.close();
  });

  test("an unknown reply id is acknowledged but not resolved", async () => {
    const client = await open();
    await client.next("ready");
    client.send({ type: "permission-reply", id: 999999, optionId: "allow" });
    expect((await client.next("permission-ack")).answered).toBe(false);
    client.close();
  });

  test("cancel on an idle socket still settles the turn", async () => {
    const client = await open();
    await client.next("ready");
    client.send({ type: "cancel" });
    expect(await client.next("done")).toMatchObject({ cancelled: true });
    client.close();
  });

  test("settings round-trip without leaking the key into detection", async () => {
    const client = await open();
    await client.next("ready");
    client.send({ type: "settings-get" });
    expect((await client.next("settings")).settings.providers).toEqual([]);

    client.send({
      type: "settings-save",
      settings: {
        providers: [
          {
            id: "p1",
            name: "本地",
            protocol: "openai",
            baseUrl: "http://127.0.0.1:9/v1",
            apiKey: "",
            models: ["m"],
            defaultModel: "m",
          },
        ],
      },
    });
    const saved = await client.next("settings");
    expect(saved.settings.providers).toHaveLength(1);
    expect(saved.settings.providers[0].hasKey).toBe(false);

    client.send({ type: "agents" });
    const agents = await client.next("agents", { timeout: 30_000 });
    expect(agents.providers.map((p: any) => p.id)).toEqual(["p1"]);
    expect(agents.providers[0]).not.toHaveProperty("apiKey");
    client.close();
  });
});
