// Minimal Agent Client Protocol (ACP) client.
//
// ACP is JSON-RPC 2.0 over stdio with one JSON object per line. The client
// drives the conversation (initialize -> session/load or session/new ->
// session/prompt) and the agent answers with `session/update` notifications,
// plus its own requests when it needs something from us
// (`session/request_permission`, `fs/*`).
//
// This module stays transport-only: the daemon decides what to do with the
// events, and `onPermission` is the single hook where an approval decision has
// to come from somewhere. Until the approval bus exists, the daemon answers it
// from the 自动批准 switch.

import { execArgv } from "./exec";

export type AcpPermissionOption = { optionId: string; name: string; kind?: string };

export type AcpHooks = {
  onText: (text: string) => void;
  onMeta?: (info: { model?: string; cwd?: string }) => void;
  onTool?: (title: string, kind?: string) => void;
  /** Return an optionId to allow, or null to refuse. */
  onPermission: (request: {
    title: string;
    kind?: string;
    options: AcpPermissionOption[];
  }) => Promise<string | null>;
};

type Pending = { resolve: (value: any) => void; reject: (error: Error) => void };

export class AcpClient {
  private proc: ReturnType<typeof Bun.spawn>;
  private nextId = 1;
  private pending = new Map<number, Pending>();
  private buffer = "";
  private closed = false;
  sessionId = "";

  private constructor(
    proc: ReturnType<typeof Bun.spawn>,
    private hooks: AcpHooks,
  ) {
    this.proc = proc;
    void this.readLoop();
  }

  static start(bin: string, args: string[], cwd: string, hooks: AcpHooks): AcpClient {
    // Windows agent CLIs are usually .cmd shims, which Bun.spawn cannot exec
    // directly; execArgv routes those through cmd.exe like the CLI adapters.
    const proc = Bun.spawn(execArgv([bin, ...args]), {
      cwd,
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
      env: process.env,
    });
    return new AcpClient(proc, hooks);
  }

  get child() {
    return this.proc;
  }

  private async readLoop() {
    const decoder = new TextDecoder();
    try {
      for await (const chunk of this.proc.stdout as ReadableStream<Uint8Array>) {
        this.buffer += decoder.decode(chunk, { stream: true });
        let index = this.buffer.indexOf("\n");
        while (index >= 0) {
          const line = this.buffer.slice(0, index).trim();
          this.buffer = this.buffer.slice(index + 1);
          if (line) this.handleLine(line);
          index = this.buffer.indexOf("\n");
        }
      }
    } catch {
      /* the process died; markPendingFailed() reports it */
    }
    this.failPending();
  }

  private handleLine(line: string) {
    let message: any;
    try {
      message = JSON.parse(line);
    } catch {
      return;
    }

    // Agent -> client request.
    if (typeof message.method === "string" && message.id !== undefined) {
      void this.handleRequest(message);
      return;
    }
    // Notification.
    if (typeof message.method === "string") {
      this.handleNotification(message.method, message.params ?? {});
      return;
    }
    // Response to one of our requests.
    const pending = this.pending.get(message.id);
    if (!pending) return;
    this.pending.delete(message.id);
    if (message.error) pending.reject(new Error(message.error.message ?? "ACP 请求失败"));
    else pending.resolve(message.result);
  }

  private handleNotification(method: string, params: any) {
    if (method !== "session/update") return;
    const update = params.update ?? {};
    if (update.sessionUpdate === "agent_message_chunk") {
      const text = update.content?.type === "text" ? update.content.text : "";
      if (text) this.hooks.onText(String(text));
      return;
    }
    if (update.sessionUpdate === "tool_call" || update.sessionUpdate === "tool_call_update") {
      const title = update.title ?? update.toolCall?.title;
      if (title) this.hooks.onTool?.(String(title), update.kind);
    }
  }

  private async handleRequest(message: any) {
    const params = message.params ?? {};
    try {
      if (message.method === "session/request_permission") {
        const options: AcpPermissionOption[] = (params.options ?? []).map((option: any) => ({
          optionId: String(option.optionId ?? ""),
          name: String(option.name ?? ""),
          kind: option.kind ? String(option.kind) : undefined,
        }));
        const picked = await this.hooks.onPermission({
          title: String(params.toolCall?.title ?? "执行器请求权限"),
          kind: params.toolCall?.kind ? String(params.toolCall.kind) : undefined,
          options,
        });
        this.respond(
          message.id,
          picked
            ? { outcome: { outcome: "selected", optionId: picked } }
            : { outcome: { outcome: "cancelled" } },
        );
        return;
      }

      if (message.method === "fs/read_text_file") {
        const text = await Bun.file(String(params.path)).text();
        this.respond(message.id, { content: text });
        return;
      }

      if (message.method === "fs/write_text_file") {
        await Bun.write(String(params.path), String(params.content ?? ""));
        this.respond(message.id, {});
        return;
      }

      // Anything else is a capability we did not advertise.
      this.respondError(message.id, -32601, `unsupported method: ${message.method}`);
    } catch (error) {
      this.respondError(message.id, -32000, error instanceof Error ? error.message : String(error));
    }
  }

  private respond(id: number, result: unknown) {
    this.send({ jsonrpc: "2.0", id, result });
  }

  private respondError(id: number, code: number, message: string) {
    this.send({ jsonrpc: "2.0", id, error: { code, message } });
  }

  private send(message: unknown) {
    if (this.closed) return;
    const stdin = this.proc.stdin;
    if (!stdin || typeof stdin === "number") return;
    try {
      stdin.write(JSON.stringify(message) + "\n");
      // Bun buffers the write; flush so the agent sees it immediately.
      stdin.flush();
    } catch {
      /* process gone */
    }
  }

  request(method: string, params: unknown): Promise<any> {
    if (this.closed) return Promise.reject(new Error("ACP 连接已关闭"));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.send({ jsonrpc: "2.0", id, method, params });
    });
  }

  notify(method: string, params: unknown) {
    this.send({ jsonrpc: "2.0", method, params });
  }

  /**
   * Reopens a session the agent kept from an earlier turn. A fresh process may
   * not know the id (most agents keep sessions in memory), so the caller has to
   * be ready to fall back to session/new.
   */
  async load(id: string, cwd: string) {
    const result = await this.request("session/load", { sessionId: id, cwd, mcpServers: [] });
    this.sessionId = String(result?.sessionId ?? id);
    return result;
  }

  /** initialize, then resume `resume` when given and supported, else session/new. */
  async handshake(cwd: string, resume?: string) {
    const init = await this.request("initialize", {
      protocolVersion: 1,
      clientCapabilities: { fs: { readTextFile: true, writeTextFile: true } },
    });
    const info = init?.agentInfo ?? {};
    if (info.name || info.version) {
      this.hooks.onMeta?.({
        model: info.version ? `${info.name ?? "ACP"} ${info.version}` : String(info.name),
      });
    }

    if (resume) {
      try {
        await this.load(resume, cwd);
        return { init, resumed: true };
      } catch {
        // Not every agent implements session/load, and a session created by a
        // previous process is usually gone. Start clean and let the caller say so.
      }
    }

    const created = await this.request("session/new", { cwd, mcpServers: [] });
    this.sessionId = String(created?.sessionId ?? "");
    if (!this.sessionId) throw new Error("agent 没有返回 sessionId");
    return { init, resumed: false };
  }

  async prompt(text: string): Promise<string> {
    const result = await this.request("session/prompt", {
      sessionId: this.sessionId,
      prompt: [{ type: "text", text }],
    });
    return String(result?.stopReason ?? "end_turn");
  }

  async cancel() {
    if (!this.closed && this.sessionId) {
      this.notify("session/cancel", { sessionId: this.sessionId });
    }
  }

  kill() {
    this.closed = true;
    try {
      this.proc.kill("SIGTERM");
    } catch {
      /* already gone */
    }
    setTimeout(() => {
      try {
        this.proc.kill("SIGKILL");
      } catch {
        /* already gone */
      }
    }, 2500).unref?.();
    this.failPending();
  }

  private failPending() {
    this.closed = true;
    for (const [, pending] of this.pending) pending.reject(new Error("ACP 进程已退出"));
    this.pending.clear();
  }
}
