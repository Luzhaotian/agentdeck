// A tiny ACP agent used only by tests: it speaks just enough of the protocol
// for the daemon's client (initialize / session/new / session/prompt /
// session/update / session/request_permission / session/cancel) so the wiring
// can be verified on a machine that has no Qoder or OpenCode installed.
//
// Run it with: bun scripts/mock-acp-agent.ts --acp

import { existsSync, readFileSync, writeFileSync } from "node:fs";

const decoder = new TextDecoder();
let buffer = "";
let sessionId = "mock-session";
let pendingPrompt: { id: number; cancelled: boolean } | null = null;
let permissionWaiter: ((optionId: string | null) => void) | null = null;
/** Remembers sessions across processes, so session/load can be exercised for real. */
const stateFile = process.env.MOCK_ACP_STATE ?? "";
let resumed = false;

function knownSessions(): string[] {
  if (!stateFile || !existsSync(stateFile)) return [];
  try {
    const parsed = JSON.parse(readFileSync(stateFile, "utf8"));
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

function remember(id: string) {
  if (!stateFile) return;
  const all = new Set(knownSessions());
  all.add(id);
  writeFileSync(stateFile, JSON.stringify([...all]));
}

function send(message: unknown) {
  process.stdout.write(JSON.stringify(message) + "\n");
}

function respond(id: number, result: unknown) {
  send({ jsonrpc: "2.0", id, result });
}

function chunk(text: string) {
  send({
    jsonrpc: "2.0",
    method: "session/update",
    params: {
      sessionId,
      update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text } },
    },
  });
}

function askPermission(title: string): Promise<string | null> {
  return new Promise((resolve) => {
    permissionWaiter = resolve;
    send({
      jsonrpc: "2.0",
      id: 9001,
      method: "session/request_permission",
      params: {
        sessionId,
        toolCall: { toolCallId: "call-1", title, kind: "execute" },
        options: [
          { optionId: "allow", name: "允许", kind: "allow_once" },
          { optionId: "deny", name: "拒绝", kind: "reject_once" },
        ],
      },
    });
  });
}

async function runPrompt(id: number, text: string) {
  pendingPrompt = { id, cancelled: false };
  if (resumed) chunk("已恢复上一轮会话。\n");
  chunk("收到：");
  chunk(text.slice(0, 40));
  // "slow" keeps the turn open so cancellation can be exercised for real.
  if (text.includes("slow")) {
    await Bun.sleep(9000);
    if (pendingPrompt?.cancelled) {
      respond(id, { stopReason: "cancelled" });
      pendingPrompt = null;
      return;
    }
    chunk("\n慢任务完成（模拟）。");
    respond(id, { stopReason: "end_turn" });
    pendingPrompt = null;
    return;
  }
  const picked = await askPermission("运行 ls -l");
  if (pendingPrompt?.cancelled) {
    respond(id, { stopReason: "cancelled" });
    pendingPrompt = null;
    return;
  }
  if (picked === "allow") {
    chunk("\n权限已允许，命令执行成功（模拟）。");
    respond(id, { stopReason: "end_turn" });
  } else {
    chunk("\n权限被拒绝，命令没有执行（模拟）。");
    respond(id, { stopReason: "refusal" });
  }
  pendingPrompt = null;
}

function handle(message: any) {
  // Response to our permission request.
  if (message.id === 9001 && permissionWaiter) {
    const optionId =
      message.result?.outcome?.outcome === "selected"
        ? String(message.result.outcome.optionId)
        : null;
    const waiter = permissionWaiter;
    permissionWaiter = null;
    waiter(optionId);
    return;
  }

  if (message.method === "initialize") {
    respond(message.id, {
      protocolVersion: 1,
      agentCapabilities: { loadSession: true, promptCapabilities: { image: false } },
      agentInfo: { name: "mock-acp", version: "0.0.1" },
      authMethods: [],
    });
    return;
  }

  if (message.method === "session/new") {
    if (stateFile) sessionId = "mock-" + Math.random().toString(16).slice(2, 10);
    remember(sessionId);
    respond(message.id, { sessionId });
    return;
  }

  if (message.method === "session/load") {
    const wanted = String(message.params?.sessionId ?? "");
    // Without MOCK_ACP_STATE nothing is persisted, so a fresh process only knows
    // the default id: the fallback path stays testable.
    const known = stateFile ? knownSessions().includes(wanted) : wanted === sessionId;
    if (!known) {
      send({
        jsonrpc: "2.0",
        id: message.id,
        error: { code: -32002, message: "session not found: " + wanted },
      });
      return;
    }
    sessionId = wanted;
    resumed = true;
    respond(message.id, { sessionId });
    return;
  }

  if (message.method === "session/prompt") {
    const text = (message.params?.prompt ?? [])
      .filter((part: any) => part?.type === "text")
      .map((part: any) => String(part.text ?? ""))
      .join("");
    void runPrompt(message.id, text);
    return;
  }

  if (message.method === "session/cancel") {
    if (pendingPrompt) pendingPrompt.cancelled = true;
    if (permissionWaiter) {
      const waiter = permissionWaiter;
      permissionWaiter = null;
      waiter(null);
    }
    return;
  }

  if (message.id !== undefined) {
    send({
      jsonrpc: "2.0",
      id: message.id,
      error: { code: -32601, message: "unsupported: " + message.method },
    });
  }
}

process.stdin.on("data", (data: Uint8Array) => {
  buffer += decoder.decode(data, { stream: true });
  let index = buffer.indexOf("\n");
  while (index >= 0) {
    const line = buffer.slice(0, index).trim();
    buffer = buffer.slice(index + 1);
    if (line) {
      try {
        handle(JSON.parse(line));
      } catch {
        /* ignore malformed input */
      }
    }
    index = buffer.indexOf("\n");
  }
});
