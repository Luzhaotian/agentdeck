import { describe, expect, test } from "bun:test";
import { buildPrompt, isQuotaError, messageText, transcript } from "../src/lib/context";
import type { Agent, Message, Session } from "../src/data";

const message = (role: "user" | "assistant", text: string): Message => ({
  id: Math.random().toString(36),
  role,
  time: "10:00",
  blocks: [{ kind: "text", text }],
});

const session = (id: string, agent: string, title: string): Session => ({
  id,
  agent,
  model: "m",
  title,
  preview: "",
  time: "刚刚",
  state: "idle",
  handoffs: [],
});

describe("transcript", () => {
  test("keeps order and labels both roles", () => {
    const text = transcript([message("user", "第一句"), message("assistant", "第二句")]);
    expect(text).toBe("用户：第一句\n\n助手：第二句");
  });

  test("drops messages without text blocks", () => {
    const empty: Message = {
      id: "x",
      role: "assistant",
      time: "10:00",
      blocks: [{ kind: "tool", name: "Bash", target: "ls", status: "done" }],
    };
    expect(transcript([empty])).toBe("");
    expect(messageText(empty)).toBe("");
  });

  test("keeps the newest messages and truncates the oldest when over budget", () => {
    const many = Array.from({ length: 10 }, (_, index) =>
      message("user", "第" + index + "条" + "x".repeat(20)),
    );
    const text = transcript(many, 120);
    expect(text).toContain("第9条");
    expect(text).not.toContain("第0条");
    expect(text.length).toBeLessThanOrEqual(150);
  });
});

describe("buildPrompt", () => {
  test("always ends with the current request and carries the cwd", () => {
    const prompt = buildPrompt("继续", {
      messages: [message("user", "之前的话")],
      sessions: [],
      handoffs: [],
      cwd: "/tmp/repo",
    });
    expect(prompt).toContain("工作目录：/tmp/repo");
    expect(prompt).toContain("## 本会话记录");
    expect(prompt).toContain("用户：之前的话");
    expect(prompt.trimEnd().endsWith("## 当前请求\n继续")).toBe(true);
  });

  test("skipHistory leaves only the request", () => {
    const prompt = buildPrompt("只发这一句", {
      messages: [message("user", "旧内容")],
      sessions: [],
      handoffs: [],
      skipHistory: true,
    });
    expect(prompt).not.toContain("旧内容");
    expect(prompt).not.toContain("## 本会话记录");
    expect(prompt).toContain("## 当前请求\n只发这一句");
  });

  test("a handoff summarises the other session and names its agent", () => {
    const catalog: Agent[] = [
      { id: "codex", name: "Codex", short: "cx", color: "#fff", cwd: "" } as Agent,
    ];
    const prompt = buildPrompt("接手", {
      messages: [message("user", "当前会话")],
      allMessages: { s2: [message("user", "另一个会话的细节")] },
      sessions: [session("s2", "codex", "WebSocket 重连策略")],
      handoffs: ["s2"],
      catalog,
    });
    expect(prompt).toContain("## 交接摘要（来自其他 Agent）");
    expect(prompt).toContain("### Codex · WebSocket 重连策略");
    expect(prompt).toContain("另一个会话的细节");
    expect(prompt).not.toContain("当前会话\n\n### Codex");
  });

  test("a handoff whose session is unknown is ignored, not crashed on", () => {
    const prompt = buildPrompt("接手", {
      messages: [],
      allMessages: {},
      sessions: [],
      handoffs: ["missing"],
    });
    expect(prompt).not.toContain("## 交接摘要");
    expect(prompt).toContain("## 当前请求");
  });

  test("falls back to the active transcript if the handoff history is missing", () => {
    const prompt = buildPrompt("接手", {
      messages: [message("user", "当前会话")],
      sessions: [session("s2", "codex", "别人的会话")],
      handoffs: ["s2"],
    });
    expect(prompt).not.toContain("## 交接摘要");
  });
});

describe("isQuotaError", () => {
  test.each([
    ["429 Too Many Requests", true],
    ["insufficient balance", true],
    ["余额不足", true],
    ["rate limit exceeded", true],
    ["HTTP 402", true],
    ["connection reset", false],
    ["permission denied", false],
  ])("%s -> %p", (text, expected) => {
    expect(isQuotaError(text)).toBe(expected);
  });
});
