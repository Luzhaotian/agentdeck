import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DaemonClient, startDaemon, type DaemonHandle } from "./helpers";

const ROOT = join(import.meta.dir, "..");
const MOCK_ACP = join(ROOT, "scripts", "mock-acp");
const stateDir = mkdtempSync(join(tmpdir(), "agentdeck-acp-state-"));

let daemon: DaemonHandle;

beforeAll(async () => {
  daemon = await startDaemon({
    env: { AGENTD_BIN_OPENCODE: MOCK_ACP, MOCK_ACP_STATE: join(stateDir, "sessions.json") },
  });
}, 40_000);

afterAll(async () => {
  await daemon?.stop();
  rmSync(stateDir, { recursive: true, force: true });
});

/** Runs one ACP turn and returns everything the daemon streamed for it. */
async function turn(client: DaemonClient, text: string, session: string) {
  client.send({ type: "prompt", agent: "opencode", text, session, autoApprove: true });
  await client.next("started");
  const chunks = await client.collect("chunk", (all) =>
    all
      .map((item) => item.text)
      .join("")
      .includes("收到"),
  );
  const done = await client.next("done");
  return { text: chunks.map((item) => item.text).join(""), done };
}

describe("ACP session/load", () => {
  test("the next turn resumes the session the previous one created", async () => {
    const client = await DaemonClient.open(daemon);
    await client.next("ready");

    const first = await turn(client, "第一轮", "s1");
    expect(first.text).not.toContain("已恢复上一轮会话");
    expect(first.done.stopReason).toBe("end_turn");

    const second = await turn(client, "第二轮", "s1");
    expect(second.text).toContain("已恢复上一轮会话");

    // A different deck session must not inherit the first one's ACP session.
    const other = await turn(client, "另一个会话", "s2");
    expect(other.text).not.toContain("已恢复上一轮会话");
    client.close();
  }, 40_000);

  test("a forgotten session falls back to a fresh one and says so", async () => {
    rmSync(join(stateDir, "sessions.json"), { force: true });
    const client = await DaemonClient.open(daemon);
    await client.next("ready");
    client.send({
      type: "prompt",
      agent: "opencode",
      text: "第三轮",
      session: "s1",
      autoApprove: true,
    });
    await client.next("started");
    const text = (
      await client.collect("chunk", (all) =>
        all
          .map((item) => item.text)
          .join("")
          .includes("收到"),
      )
    )
      .map((item) => item.text)
      .join("");
    expect(text).toContain("上一轮的 ACP 会话已不存在");
    expect(text).toContain("收到");
    expect((await client.next("done")).stopReason).toBe("end_turn");
    client.close();
  }, 40_000);
});
