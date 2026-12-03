type SocketData = { authed: boolean };

const token = process.env.AGENTD_TOKEN ?? crypto.randomUUID();
const port = Number(process.env.AGENTD_PORT ?? 0);

const server = Bun.serve<SocketData>({
  hostname: "127.0.0.1",
  port,
  fetch(request, srv) {
    const url = new URL(request.url);
    if (url.pathname === "/health") {
      return Response.json({ ok: true, pid: process.pid, version: "0.1.0" });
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
      ws.send(JSON.stringify({ type: "ready", version: "0.1.0" }));
    },
    async message(ws, raw) {
      let payload: { type?: string; text?: string };
      try {
        payload = JSON.parse(String(raw));
      } catch {
        ws.send(JSON.stringify({ type: "error", message: "invalid json" }));
        return;
      }

      if (payload.type === "ping") {
        ws.send(JSON.stringify({ type: "pong", at: Date.now() }));
        return;
      }

      if (payload.type === "prompt") {
        const text = String(payload.text ?? "");
        const reply =
          "这是 agentd 的 mock 流式回复。接入 ACP 后，这里会变成 " +
          "session/update 事件。你刚才说：" +
          text.slice(0, 120);

        for (const chunk of reply.match(/.{1,8}/gs) ?? []) {
          ws.send(JSON.stringify({ type: "chunk", text: chunk }));
          await Bun.sleep(24);
        }
        ws.send(JSON.stringify({ type: "done" }));
      }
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
