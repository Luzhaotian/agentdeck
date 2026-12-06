import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const ROOT = join(import.meta.dir, "..");

export type DaemonHandle = {
  port: number;
  token: string;
  pid: number;
  dir: string;
  dbPath: string;
  base: string;
  logs: () => string;
  /** Stops the daemon; `keepData` leaves the sqlite file for a restart test. */
  stop: (options?: { keepData?: boolean }) => Promise<void>;
};

/**
 * Spawns the real daemon in a throwaway data directory. Every test file gets its
 * own database, so the per-database lock never fights between suites.
 */
export async function startDaemon(
  options: { env?: Record<string, string>; cwd?: string; dbPath?: string } = {},
): Promise<DaemonHandle> {
  const dir = options.dbPath
    ? dirname(options.dbPath)
    : mkdtempSync(join(tmpdir(), "agentdeck-test-"));
  const dbPath = options.dbPath ?? join(dir, "test.db");
  let stdout = "";
  let stderr = "";
  const proc = Bun.spawn([process.execPath, "run", "daemon/src/index.ts"], {
    cwd: ROOT,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
    env: {
      ...process.env,
      AGENTD_PORT: "0",
      AGENTD_DB: dbPath,
      AGENTD_CWD: options.cwd ?? ROOT,
      ...options.env,
    },
  });

  void (async () => {
    const decoder = new TextDecoder();
    for await (const chunk of proc.stdout as ReadableStream<Uint8Array>) {
      stdout += decoder.decode(chunk, { stream: true });
    }
  })();
  void (async () => {
    const decoder = new TextDecoder();
    for await (const chunk of proc.stderr as ReadableStream<Uint8Array>) {
      stderr += decoder.decode(chunk, { stream: true });
    }
  })();

  const started = Date.now();
  let handshake: { port: number; token: string; pid: number } | null = null;
  while (!handshake) {
    const line = stdout.split("\n").find((item) => item.includes('"event":"listening"'));
    if (line) {
      try {
        handshake = JSON.parse(line);
      } catch {
        /* wait for the rest of the line */
      }
    }
    if (Date.now() - started > 15_000) {
      proc.kill();
      throw new Error("daemon did not start in 15s: " + stdout + stderr);
    }
    if (!handshake) await Bun.sleep(25);
  }

  return {
    port: handshake.port,
    token: handshake.token,
    pid: handshake.pid,
    dir,
    dbPath,
    base: "http://127.0.0.1:" + handshake.port,
    logs: () => stdout + stderr,
    async stop(options: { keepData?: boolean } = {}) {
      try {
        proc.kill();
      } catch {
        /* already gone */
      }
      await proc.exited.catch(() => {});
      if (!options.keepData) rmSync(dir, { recursive: true, force: true });
    },
  };
}

type Waiter = {
  type: string;
  predicate?: (message: any) => boolean;
  resolve: (message: any) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

/** One WebSocket client with a message queue and type-based waits. */
export class DaemonClient {
  private readonly socket: WebSocket;
  private readonly queue: any[] = [];
  private readonly waiters: Waiter[] = [];
  private closed = false;

  private constructor(socket: WebSocket) {
    this.socket = socket;
    socket.onmessage = (event) => {
      let message: any;
      try {
        message = JSON.parse(String(event.data));
      } catch {
        return;
      }
      this.queue.push(message);
      this.drain();
    };
  }

  static async open(handle: DaemonHandle): Promise<DaemonClient> {
    const socket = new WebSocket("ws://127.0.0.1:" + handle.port + "/?token=" + handle.token);
    const client = new DaemonClient(socket);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("websocket open timeout")), 8000);
      socket.onopen = () => {
        clearTimeout(timer);
        resolve();
      };
      socket.onerror = () => {
        clearTimeout(timer);
        reject(new Error("websocket error"));
      };
    });
    return client;
  }

  send(payload: Record<string, unknown>) {
    this.socket.send(JSON.stringify(payload));
  }

  /** Resolves with the first message of `type` (optionally matching predicate). */
  next(
    type: string,
    options: { timeout?: number; predicate?: (message: any) => boolean } = {},
  ): Promise<any> {
    const predicate = options.predicate;
    const index = this.queue.findIndex(
      (item) => item.type === type && (!predicate || predicate(item)),
    );
    if (index >= 0) return Promise.resolve(this.queue.splice(index, 1)[0]);
    return new Promise((resolve, reject) => {
      const waiter: Waiter = {
        type,
        predicate,
        resolve,
        reject,
        timer: setTimeout(() => {
          const at = this.waiters.indexOf(waiter);
          if (at >= 0) this.waiters.splice(at, 1);
          reject(
            new Error(
              'timeout waiting for "' + type + '": ' + JSON.stringify(this.queue.slice(-6)),
            ),
          );
        }, options.timeout ?? 15_000),
      };
      this.waiters.push(waiter);
    });
  }

  /** Collects every message of `type` until `done` returns true. */
  async collect(type: string, done: (all: any[]) => boolean, timeout = 20_000) {
    const all: any[] = [];
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      const index = this.queue.findIndex((item) => item.type === type);
      if (index >= 0) {
        all.push(this.queue.splice(index, 1)[0]);
        if (done(all)) return all;
        continue;
      }
      await Bun.sleep(20);
    }
    throw new Error('collect("' + type + '") timed out: ' + JSON.stringify(all.slice(-4)));
  }

  private drain() {
    for (let index = 0; index < this.waiters.length; index += 1) {
      const waiter = this.waiters[index];
      const at = this.queue.findIndex(
        (item) => item.type === waiter.type && (!waiter.predicate || waiter.predicate(item)),
      );
      if (at < 0) continue;
      clearTimeout(waiter.timer);
      this.waiters.splice(index, 1);
      index -= 1;
      waiter.resolve(this.queue.splice(at, 1)[0]);
    }
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    try {
      this.socket.close();
    } catch {
      /* already closed */
    }
  }
}

/** Runs a shell command in `cwd`, returning trimmed stdout. */
export function sh(command: string, cwd: string) {
  const result = Bun.spawnSync(["bash", "-lc", command], {
    cwd,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  if (result.exitCode !== 0) {
    throw new Error(
      "command failed (" + result.exitCode + "): " + command + "\n" + result.stderr.toString(),
    );
  }
  return result.stdout.toString().trim();
}

/** A throwaway git repository with one commit. */
export function makeRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), "agentdeck-repo-"));
  sh(
    "git init -q -b main && git -c user.name=Test -c user.email=test@example.com commit -q --allow-empty -m init",
    dir,
  );
  return dir;
}

export function removeRepo(dir: string) {
  rmSync(dir, { recursive: true, force: true });
}
