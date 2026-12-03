import { invoke } from "@tauri-apps/api/core";

export type DaemonInfo = {
  port: number;
  token: string;
};

export type PromptHandlers = {
  onChunk: (text: string) => void;
  onDone: () => void;
  onError: (message: string) => void;
};

export type PromptOptions = {
  agent?: string;
  model?: string;
  cwd?: string;
};

let infoPromise: Promise<DaemonInfo | null> | null = null;

export function getDaemonInfo() {
  if (!infoPromise) {
    infoPromise = invoke<DaemonInfo | null>("daemon_info").catch(() => null);
  }
  return infoPromise;
}

/**
 * Opens a short-lived WebSocket to agentd for one prompt and streams chunks.
 * Resolves with a disposer that cancels the stream.
 */
export async function promptDaemon(
  text: string,
  handlers: PromptHandlers,
  options: PromptOptions = {},
): Promise<() => void> {
  const info = await getDaemonInfo();
  if (!info) throw new Error("agentd sidecar 未启动");

  const socket = new WebSocket(
    `ws://127.0.0.1:${info.port}/ws?token=${encodeURIComponent(info.token)}`,
  );
  let settled = false;
  let opened = false;

  const fail = (message: string) => {
    if (settled) return;
    settled = true;
    window.clearTimeout(timeout);
    try {
      socket.close();
    } catch {
      /* noop */
    }
    handlers.onError(message);
  };

  const timeout = window.setTimeout(() => {
    if (!opened) fail("连接 agentd 超时");
  }, 5000);

  socket.onopen = () => {
    opened = true;
    socket.send(
      JSON.stringify({
        type: "prompt",
        text,
        agent: options.agent,
        model: options.model,
        cwd: options.cwd,
      }),
    );
  };

  socket.onmessage = (event) => {
    let payload: { type?: string; text?: string; message?: string };
    try {
      payload = JSON.parse(String(event.data));
    } catch {
      return;
    }
    if (payload.type === "chunk") {
      handlers.onChunk(String(payload.text ?? ""));
    } else if (payload.type === "done") {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeout);
      socket.close();
      handlers.onDone();
    } else if (payload.type === "error") {
      fail(String(payload.message ?? "agentd 返回错误"));
    }
  };

  socket.onerror = () => fail("agentd 连接失败");
  socket.onclose = () => {
    if (!settled) fail("agentd 连接已关闭");
  };

  return () => {
    settled = true;
    window.clearTimeout(timeout);
    socket.close();
  };
}
