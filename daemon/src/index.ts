import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

type SocketData = {
  authed: boolean;
  child?: ReturnType<typeof Bun.spawn>;
  cancelled?: boolean;
};

type PromptPayload = {
  type: "prompt";
  text?: string;
  agent?: string;
  model?: string;
  cwd?: string;
};

type Snapshot = {
  sessions?: unknown;
  messages?: unknown;
};

const parentPid = process.ppid;

// When the desktop app exits (or is killed during a dev rebuild), this process
// gets reparented to launchd. Exit instead of leaking an orphaned sidecar.
if (parentPid > 1) {
  setInterval(() => {
    if (process.ppid !== parentPid) process.exit(0);
  }, 1500);
}

const token = process.env.AGENTD_TOKEN ?? crypto.randomUUID();
const port = Number(process.env.AGENTD_PORT ?? 0);
const workspace = process.env.AGENTD_CWD?.trim() || process.cwd();

const dbPath =
  process.env.AGENTD_DB ??
  join(homedir(), "Library", "Application Support", "AgentDeck", "agentdeck.db");

let db: Database | null = null;
try {
  mkdirSync(dirname(dbPath), { recursive: true });
  db = new Database(dbPath);
  db.run(
    "CREATE TABLE IF NOT EXISTS snapshot (id INTEGER PRIMARY KEY CHECK (id = 1), json TEXT NOT NULL, updated_at TEXT NOT NULL)",
  );
} catch (error) {
  console.error("agentd: sqlite unavailable", error);
}

function loadSnapshot() {
  if (!db) return null;
  try {
    const row = db.query("SELECT json FROM snapshot WHERE id = 1").get() as
      | { json: string }
      | null;
    return row ? JSON.parse(row.json) : null;
  } catch {
    return null;
  }
}

function saveSnapshot(snapshot: Snapshot) {
  if (!db) return false;
  const json = JSON.stringify({
    sessions: Array.isArray(snapshot.sessions) ? snapshot.sessions : [],
    messages: snapshot.messages && typeof snapshot.messages === "object" ? snapshot.messages : {},
  });
  if (json.length > 20_000_000) throw new Error("snapshot too large");
  db.run(
    "INSERT INTO snapshot (id, json, updated_at) VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE SET json = excluded.json, updated_at = excluded.updated_at",
    [json, new Date().toISOString()],
  );
  return true;
}

function send(ws: Bun.ServerWebSocket<SocketData>, payload: unknown) {
  ws.send(JSON.stringify(payload));
}

function buildCommand(payload: PromptPayload, cwd: string): { args: string[]; label: string } {
  const agent = (payload.agent ?? "claude").toLowerCase();
  const text = String(payload.text ?? "");
  const model = payload.model?.trim();

  if (agent === "claude" || agent === "claude-code") {
    const args = [
      "claude",
      "-p",
      text,
      "--output-format",
      "stream-json",
      "--verbose",
      "--include-partial-messages",
      // Non-interactive runs cannot answer permission prompts; let the agent
      // edit files in its workspace without silently stalling.
      "--permission-mode",
      "acceptEdits",
    ];
    if (model) args.push("--model", model);
    return { args, label: "Claude Code" };
  }

  if (agent === "cursor" || agent === "cursor-agent") {
    const args = [
      "cursor-agent",
      "-p",
      text,
      "--output-format",
      "stream-json",
      "--stream-partial-output",
      "--workspace",
      cwd,
    ];
    if (model) args.push("--model", model);
    return { args, label: "Cursor Agent" };
  }

  if (agent === "codex") {
    const args = ["codex", "exec", "--json", "--skip-git-repo-check"];
    if (model) args.push("--model", model);
    args.push(text);
    return { args, label: "Codex" };
  }

  if (agent === "api") {
    throw new Error(
      "API Key 直连还没有配置供应商。请在「设置 → 模型 → 添加提供商」里填入 Base URL 与 Key（下一版会接入这张表单）。",
    );
  }

  if (agent === "qoder" || agent === "opencode") {
    throw new Error(
      `${agent} 需要 ACP 适配器，本机还没有安装对应 CLI。装好后在 agentd 里启用 ACP 通道即可。`,
    );
  }

  throw new Error(`未知执行器：${agent}`);
}

const server = Bun.serve<SocketData>({
  hostname: "127.0.0.1",
  port,
  fetch(request, srv) {
    const url = new URL(request.url);
    if (url.pathname === "/health") {
      return Response.json({ ok: true, pid: process.pid, version: "0.3.0", db: Boolean(db) });
    }

    const supplied =
      url.searchParams.get("token") ??
      request.headers.get("authorization")?.replace(/^Bearer\s+/i, "");

    if (supplied !== token) {
      return new Response("unauthorized", { status: 401 });
    }

    if (url.pathname === "/state") {
      return Response.json({ snapshot: loadSnapshot() });
    }

    if (srv.upgrade(request, { data: { authed: true } })) return;

    return new Response("websocket upgrade required", { status: 426 });
  },
  websocket: {
    open(ws) {
      send(ws, { type: "ready", version: "0.3.0", db: Boolean(db) });
    },
    async message(ws, raw) {
      let payload: { type?: string } & PromptPayload & Snapshot;
      try {
        payload = JSON.parse(String(raw));
      } catch {
        send(ws, { type: "error", message: "invalid json" });
        return;
      }

      if (payload.type === "ping") {
        send(ws, { type: "pong", at: Date.now() });
        return;
      }

      if (payload.type === "load") {
        send(ws, { type: "state", snapshot: loadSnapshot() });
        return;
      }

      if (payload.type === "save") {
        try {
          const saved = saveSnapshot(payload);
          send(ws, { type: "saved", ok: saved, at: Date.now() });
        } catch (error) {
          send(ws, {
            type: "save-error",
            message: error instanceof Error ? error.message : String(error),
          });
        }
        return;
      }

      if (payload.type === "cancel") {
        const child = ws.data.child;
        ws.data.child = undefined;
        ws.data.cancelled = true;
        if (child) {
          try {
            child.kill("SIGTERM");
          } catch {
            /* already gone */
          }
          // Escalate if the CLI ignores SIGTERM.
          setTimeout(() => {
            try {
              child.kill("SIGKILL");
            } catch {
              /* already gone */
            }
          }, 2500);
        }
        send(ws, { type: "done", cancelled: true });
        return;
      }

      if (payload.type !== "prompt") return;

      if (ws.data.child) {
        send(ws, { type: "error", message: "这个连接上已经有一个任务在运行" });
        return;
      }

      const cwd = payload.cwd?.trim() || workspace;
      ws.data.cancelled = false;
      let command: { args: string[]; label: string };
      try {
        command = buildCommand(payload, cwd);
      } catch (error) {
        send(ws, { type: "error", message: error instanceof Error ? error.message : String(error) });
        return;
      }

      send(ws, { type: "started", agent: command.label, cwd });

      const proc = Bun.spawn(command.args, {
        cwd,
        // Claude Code reads stdin as extra prompt text and blocks until EOF,
        // so never hand it a pipe that stays open for the life of the app.
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
        env: process.env,
      });
      ws.data.child = proc;

      let stderr = "";
      void (async () => {
        const decoder = new TextDecoder();
        for await (const chunk of proc.stderr) {
          stderr = (stderr + decoder.decode(chunk)).slice(-2000);
        }
      })();

      let buffer = "";
      let streamedText = false;
      let fallbackText = "";
      const decoder = new TextDecoder();

      const handleLine = (line: string) => {
        if (!line.trim()) return;
        let event: any;
        try {
          event = JSON.parse(line);
        } catch {
          return;
        }

        if (event.type === "system" && event.subtype === "init" && event.model) {
          send(ws, {
            type: "meta",
            model: String(event.model),
            cwd: event.cwd ? String(event.cwd) : undefined,
          });
          return;
        }

        if (event.type === "stream_event") {
          const inner = event.event;
          if (
            inner?.type === "content_block_delta" &&
            inner.delta?.type === "text_delta" &&
            inner.delta.text
          ) {
            streamedText = true;
            send(ws, { type: "chunk", text: String(inner.delta.text) });
          }
          return;
        }

        if (event.type === "assistant") {
          for (const block of event.message?.content ?? []) {
            if (block?.type === "text" && block.text) fallbackText += block.text;
          }
          return;
        }

        // Codex CLI: {"type":"item.completed","item":{"type":"agent_message","text":"…"}}
        if (event.type === "item.completed" && event.item?.type === "agent_message") {
          if (event.item.text) fallbackText += String(event.item.text);
          return;
        }
        if (event.msg?.type === "agent_message" && event.msg.message) {
          fallbackText += String(event.msg.message);
          return;
        }

        if (event.type === "result" && event.is_error) {
          send(ws, { type: "error", message: String(event.result ?? "执行器返回错误") });
        }
      };

      try {
        for await (const chunk of proc.stdout) {
          buffer += decoder.decode(chunk, { stream: true });
          let index = buffer.indexOf("\n");
          while (index >= 0) {
            handleLine(buffer.slice(0, index));
            buffer = buffer.slice(index + 1);
            index = buffer.indexOf("\n");
          }
        }
        if (buffer.trim()) handleLine(buffer);
        await proc.exited;

        if (!streamedText && fallbackText) {
          send(ws, { type: "chunk", text: fallbackText });
          streamedText = true;
        }

        if (ws.data.cancelled) return;
        if (!streamedText) {
          send(ws, {
            type: "error",
            message: stderr.trim().slice(-500) || "执行器没有返回文本",
          });
        } else {
          send(ws, { type: "done", exitCode: proc.exitCode });
        }
      } catch (error) {
        if (!ws.data.cancelled) {
          send(ws, {
            type: "error",
            message: error instanceof Error ? error.message : String(error),
          });
        }
      } finally {
        if (ws.data.child === proc) ws.data.child = undefined;
      }
    },
    close(ws) {
      ws.data.child?.kill();
      ws.data.child = undefined;
    },
  },
});

console.log(
  JSON.stringify({
    event: "listening",
    port: server.port,
    token,
    pid: process.pid,
    db: Boolean(db),
  }),
);
