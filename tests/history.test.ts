import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { listHistory, readHistory } from "../daemon/src/history";
import { DaemonClient, startDaemon } from "./helpers";

/* Mirrors what the two CLIs actually do to a workspace path. */
function claudeSegment(cwd: string) {
  return cwd.replace(/[^a-zA-Z0-9]/g, "-");
}

function cursorSegment(cwd: string) {
  return cwd.replace(/^[\\/]+/, "").replace(/[^a-zA-Z0-9]/g, "-");
}

function claudeLine(role: "user" | "assistant", text: string, extra: Record<string, unknown> = {}) {
  return JSON.stringify({
    type: role,
    message: { role, content: [{ type: "text", text }] },
    ...extra,
  });
}

/** Builds the on-disk layout each CLI uses, under a throwaway history root. */
function fixture() {
  const root = mkdtempSync(join(tmpdir(), "agentdeck-hist-"));
  const workspace = join(root, "ws");
  mkdirSync(workspace, { recursive: true });

  const claudeDir = join(root, "claude", claudeSegment(workspace));
  mkdirSync(claudeDir, { recursive: true });
  writeFileSync(
    join(claudeDir, "session-a.jsonl"),
    [
      claudeLine("user", "<command-name>/init</command-name> 先读一遍仓库结构"),
      claudeLine("assistant", "看完了，入口在 src/main.tsx。"),
      // Sub-agent chatter and meta rows must not show up in the import.
      claudeLine("assistant", "内部子代理日志", { isSidechain: true }),
      claudeLine("user", "书签", { isMeta: true }),
      claudeLine(
        "user",
        "你正在 AgentDeck 桌面端里执行任务。下面是同一会话的历史记录。\n\n## 当前请求\n顺手补一条测试",
      ),
      claudeLine("assistant", "补好了，pnpm test 通过。"),
    ].join("\n"),
  );

  const cursorDir = join(root, "cursor", cursorSegment(workspace), "agent-transcripts");
  mkdirSync(cursorDir, { recursive: true });
  // Shape copied from a real ~/.cursor/projects/*/agent-transcripts file:
  // markers are unindented, their payload is indented, and the thinking text
  // sits between the marker and the first blank line.
  const cursorFixture = [
    "user:",
    "<user_query>",
    "OAuth 回跳为什么要校验 next",
    "</user_query>",
    "",
    "assistant:",
    "[Thinking] ",
    "先想一下开放重定向的常见做法。",
    "",
    "因为开放重定向。",
    "[Tool call] Read",
    "  path: /tmp/x.ts",
    "[Tool result] Read",
    "",
    "只允许相对路径。",
  ];
  writeFileSync(join(cursorDir, "chat.txt"), cursorFixture.join("\n"));

  // Another workspace: Codex files everything under one date tree.
  const codexDir = join(root, "codex", "2026", "12", "06");
  mkdirSync(codexDir, { recursive: true });
  writeFileSync(
    join(codexDir, "rollout-other.jsonl"),
    [
      JSON.stringify({ type: "session_meta", payload: { cwd: join(root, "elsewhere") } }),
      JSON.stringify({
        type: "response_item",
        payload: { type: "message", role: "user", content: [{ text: "别的工作区" }] },
      }),
    ].join("\n"),
  );
  writeFileSync(
    join(codexDir, "rollout-here.jsonl"),
    [
      JSON.stringify({ type: "session_meta", payload: { cwd: workspace } }),
      JSON.stringify({
        type: "response_item",
        payload: { type: "message", role: "user", content: [{ text: "跑一下 codex" }] },
      }),
      JSON.stringify({
        type: "response_item",
        payload: { type: "message", role: "assistant", content: [{ text: "跑完了" }] },
      }),
    ].join("\n"),
  );

  return { root, workspace };
}

describe("history readers", () => {
  test("lists the transcripts written for this workspace only", () => {
    const { root, workspace } = fixture();
    process.env.AGENTD_HISTORY_ROOT = root;
    try {
      const sessions = listHistory(workspace);
      const agents = sessions.map((item) => item.agent).sort();
      // The Codex rollout for another cwd is filtered out by session_meta.
      expect(agents).toEqual(["claude", "codex", "cursor"]);
      const claude = sessions.find((item) => item.agent === "claude");
      expect(claude?.turnCount).toBe(4);
      // The slash-command wrapper is not part of the prompt.
      expect(claude?.title).toBe("先读一遍仓库结构");
      const cursor = sessions.find((item) => item.agent === "cursor");
      expect(cursor?.turnCount).toBe(2);
      const codex = sessions.find((item) => item.agent === "codex");
      expect(codex?.title).toBe("跑一下 codex");
    } finally {
      delete process.env.AGENTD_HISTORY_ROOT;
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("drops thinking and tool chatter from a cursor transcript", () => {
    const { root, workspace } = fixture();
    process.env.AGENTD_HISTORY_ROOT = root;
    try {
      const cursor = listHistory(workspace).find((item) => item.agent === "cursor");
      const thread = readHistory(cursor!.id);
      expect(thread?.turns.length).toBe(2);
      const answer = thread!.turns[1].text;
      expect(answer).toContain("因为开放重定向。");
      expect(answer).toContain("只允许相对路径。");
      expect(answer).not.toContain("[Tool call]");
      expect(answer).not.toContain("path: /tmp/x.ts");
      expect(answer).not.toContain("先想一下");
      expect(thread!.turns[0].text).toBe("OAuth 回跳为什么要校验 next");
    } finally {
      delete process.env.AGENTD_HISTORY_ROOT;
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("refuses ids outside the transcript roots", () => {
    const { root, workspace } = fixture();
    process.env.AGENTD_HISTORY_ROOT = root;
    try {
      expect(readHistory("claude:/etc/passwd")).toBeNull();
      expect(readHistory("nonsense")).toBeNull();
      const claude = listHistory(workspace).find((item) => item.agent === "claude");
      expect(readHistory(claude!.id)?.turns.length).toBe(4);
    } finally {
      delete process.env.AGENTD_HISTORY_ROOT;
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("history over the daemon socket", () => {
  test("lists and imports a transcript", async () => {
    const { root, workspace } = fixture();
    const data = mkdtempSync(join(tmpdir(), "agentdeck-data-"));
    const daemon = await startDaemon({
      cwd: workspace,
      env: { AGENTD_HISTORY_ROOT: root, AGENTD_DATA: data },
    });
    const client = await DaemonClient.open(daemon);
    try {
      client.send({ type: "history", cwd: workspace });
      const listed = await client.next("history");
      expect(listed.sessions.length).toBe(3);
      const target = listed.sessions.find((item: { agent: string }) => item.agent === "claude");

      client.send({ type: "history-import", id: target.id });
      const imported = await client.next("history-imported");
      expect(imported.error).toBeUndefined();
      expect(imported.thread.turns.length).toBe(4);
      expect(imported.thread.turns[0].role).toBe("user");

      client.send({ type: "history-import", id: "claude:/etc/passwd" });
      const missing = await client.next("history-imported");
      expect(missing.thread).toBeNull();
      expect(missing.error).toContain("找不到");
    } finally {
      client.close();
      await daemon.stop();
      rmSync(root, { recursive: true, force: true });
      rmSync(data, { recursive: true, force: true });
    }
  }, 25_000);
});
