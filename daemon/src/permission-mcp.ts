/**
 * The MCP server Claude Code starts when a turn passes
 * `--permission-prompt-tool mcp__agentdeck__approval`. It speaks newline
 * delimited JSON-RPC over stdio, forwards every permission prompt to the
 * daemon (which parks it on the streaming socket and shows a card in the
 * window), and turns the answer into the decision object the CLI expects.
 *
 * This file has to stay dependency-free: the daemon re-executes itself with
 * `--mcp-permission`, in dev through Bun and in release as the compiled
 * sidecar, so anything that only exists in one of those worlds would break.
 */

type Json = Record<string, unknown>;

type Decision =
  | { behavior: "allow"; updatedInput?: Json }
  | { behavior: "deny"; message: string; interrupt?: boolean };

const PROTOCOL_VERSION = "2024-11-05";

export const TOOL_NAME = "approval";

const TOOL_SCHEMA = {
  type: "object",
  properties: {
    tool_name: { type: "string", description: "Tool the agent wants to run" },
    input: { type: "object", description: "Arguments the agent passed to the tool" },
    tool_use_id: { type: "string", description: "Identifier of this tool call" },
  },
  required: ["tool_name", "input"],
};

function write(message: Json) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

function reply(id: unknown, result: Json) {
  write({ jsonrpc: "2.0", id, result });
}

function fail(id: unknown, code: number, message: string) {
  write({ jsonrpc: "2.0", id, error: { code, message } });
}

/** One-line summary of the tool call, so the card reads like the command. */
export function describeCall(tool: string, input: Json): string {
  const detail =
    typeof input.command === "string"
      ? input.command
      : typeof input.file_path === "string"
        ? input.file_path
        : typeof input.url === "string"
          ? input.url
          : typeof input.pattern === "string"
            ? input.pattern
            : "";
  const text = String(detail).replace(/\s+/g, " ").trim();
  const cut = text.length > 240 ? `${text.slice(0, 240)}…` : text;
  return cut && cut !== tool ? `${tool}：${cut}` : tool;
}

async function askDaemon(tool: string, input: Json): Promise<Decision> {
  const url = process.env.AGENTD_PERM_URL?.trim();
  const token = process.env.AGENTD_PERM_TOKEN?.trim();
  const session = process.env.AGENTD_PERM_SESSION?.trim() ?? "";
  if (!url || !token) {
    return { behavior: "deny", message: "AgentDeck 审批通道没有配置，这一条按拒绝处理。" };
  }
  try {
    const response = await fetch(`${url}/permission`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ session, tool, input }),
      // The daemon itself gives up after three minutes; this bound only keeps
      // the CLI from waiting forever if the daemon vanished mid-request.
      signal: AbortSignal.timeout(200_000),
    });
    if (!response.ok) {
      return {
        behavior: "deny",
        message: `AgentDeck 审批通道返回 ${response.status}，这一条按拒绝处理。`,
      };
    }
    const decision = (await response.json()) as Decision;
    if (decision?.behavior === "allow") return { behavior: "allow" };
    return {
      behavior: "deny",
      message: String(decision?.message || "用户在 AgentDeck 里拒绝了这一步。"),
    };
  } catch (error) {
    return {
      behavior: "deny",
      message: `连不上 AgentDeck（${error instanceof Error ? error.message : String(error)}），这一条按拒绝处理。`,
    };
  }
}

async function callTool(id: unknown, params: Json) {
  const tool = typeof params.name === "string" ? params.name : "";
  if (tool !== TOOL_NAME) {
    fail(id, -32602, `unknown tool: ${tool}`);
    return;
  }
  const args = (params.arguments ?? {}) as Json;
  const toolName = typeof args.tool_name === "string" ? args.tool_name : "工具";
  const input = (args.input ?? {}) as Json;
  const decision = await askDaemon(toolName, input);
  // The CLI's allow schema requires `updatedInput` (it is not optional), so
  // echo the original arguments back; a deny without a message fails too.
  const payload: Decision =
    decision.behavior === "allow" ? { behavior: "allow", updatedInput: input } : decision;
  reply(id, { content: [{ type: "text", text: JSON.stringify(payload) }] });
}

async function handle(message: Json) {
  const id = message.id;
  const method = typeof message.method === "string" ? message.method : "";
  const params = (message.params ?? {}) as Json;

  // Notifications carry no id and must never be answered.
  if (id === undefined) return;

  switch (method) {
    case "initialize":
      reply(id, {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: { name: "agentdeck-approvals", version: "1.0.0" },
      });
      return;
    case "ping":
      reply(id, {});
      return;
    case "tools/list":
      reply(id, {
        tools: [
          {
            name: TOOL_NAME,
            description:
              "Ask the AgentDeck window whether the agent may run a tool. Returns {behavior: allow} or {behavior: deny, message}.",
            inputSchema: TOOL_SCHEMA,
          },
        ],
      });
      return;
    case "tools/call":
      await callTool(id, params);
      return;
    default:
      fail(id, -32601, `method not supported: ${method}`);
  }
}

let buffer = "";

/** Reads newline delimited JSON from stdin until the CLI closes the pipe. */
export async function runPermissionMcp() {
  const decoder = new TextDecoder();
  for await (const chunk of Bun.stdin.stream()) {
    buffer += decoder.decode(chunk, { stream: true });
    let index = buffer.indexOf("\n");
    while (index >= 0) {
      const line = buffer.slice(0, index).trim();
      buffer = buffer.slice(index + 1);
      index = buffer.indexOf("\n");
      if (!line) continue;
      let message: Json;
      try {
        message = JSON.parse(line) as Json;
      } catch {
        continue;
      }
      // Each request is handled in order, but the permission call parks until
      // the window answers, so run it detached and keep reading stdin.
      void handle(message);
    }
  }
}
