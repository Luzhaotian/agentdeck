type SocketData = {
  authed: boolean;
  child?: ReturnType<typeof Bun.spawn>;
};

type PromptPayload = {
  type: "prompt";
  text?: string;
  agent?: string;
  model?: string;
  cwd?: string;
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

  throw new Error(`执行器 ${agent} 还没有接入 agentd，目前支持 claude 与 cursor`);
}

const server = Bun.serve<SocketData>({
  hostname: "127.0.0.1",
  port,
  fetch(request, srv) {
    const url = new URL(request.url);
    if (url.pathname === "/health") {
      return Response.json({ ok: true, pid: process.pid, version: "0.2.0" });
    }

    const supplied =
      url.searchParams.get("token") ??
      request.headers.get("authorization")?.replace(/^Bearer\s+/i, "");

    if (supplied !== token) {
      return new Response("unauthorized", { status: 401 });
    }

    if (srv.upgrade(request, { data: { authed: true } })) return;

    return new Response("websocket upgrade required", { status: 426 });
  },
  websocket: {
    open(ws) {
      send(ws, { type: "ready", version: "0.2.0" });
    },
    async message(ws, raw) {
      let payload: { type?: string } & PromptPayload;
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

      if (payload.type === "cancel") {
        ws.data.child?.kill();
        ws.data.child = undefined;
        send(ws, { type: "done", cancelled: true });
        return;
      }

      if (payload.type !== "prompt") return;

      if (ws.data.child) {
        send(ws, { type: "error", message: "这个连接上已经有一个任务在运行" });
        return;
      }

      const cwd = payload.cwd?.trim() || process.env.AGENTD_CWD || process.cwd();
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

        if (!streamedText) {
          send(ws, {
            type: "error",
            message: stderr.trim().slice(-500) || "执行器没有返回文本",
          });
        } else {
          send(ws, { type: "done", exitCode: proc.exitCode });
        }
      } catch (error) {
        send(ws, {
          type: "error",
          message: error instanceof Error ? error.message : String(error),
        });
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
  }),
);
