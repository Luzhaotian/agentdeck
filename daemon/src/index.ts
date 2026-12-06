import { Database } from "bun:sqlite";
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, hostname, userInfo } from "node:os";
import { basename, dirname, join } from "node:path";

import { AcpClient } from "./acp";
import { listHistory, readHistory } from "./history";
import { execArgv as execArgvShared, IS_WINDOWS } from "./exec";
import { describeCall, runPermissionMcp, TOOL_NAME as PERMISSION_TOOL } from "./permission-mcp";
import { Orchestrator, parsePlan, type AgentRef, type PlanItem, type Task } from "./orchestrator";
import { secretDelete, secretGet, secretSet } from "./secrets";
import { runCliTurn } from "./turns";
import {
  emptySettings,
  listModels,
  normalizeSettings,
  runProviderTurn,
  type ProviderConfig,
  type Settings,
} from "./providers";

// Claude Code starts this binary again as an MCP server whenever a turn asks
// for per-request approvals (`--permission-prompt-tool`), so that mode has to
// exit before any of the daemon's side effects run: no database, no lock file,
// no port. It speaks JSON-RPC over stdio and talks back over loopback HTTP.
if (process.argv.includes("--mcp-permission")) {
  await runPermissionMcp();
  process.exit(0);
}

/** Kept in lockstep with package.json / tauri.conf.json / Cargo.toml. */
const VERSION = "0.2.6";

type SocketData = {
  authed: boolean;
  child?: ReturnType<typeof Bun.spawn>;
  /** Set while an ACP conversation owns this socket. */
  acp?: AcpClient;
  /** Set while an API-key provider (direct HTTP) owns this socket. */
  abort?: AbortController;
  cancelled?: boolean;
  /** UI session this socket speaks for, so a permission reply can be routed. */
  owner?: string;
};

type PendingPermission = {
  /** The socket whose turn is parked; closing it refuses the request. */
  socket: Bun.ServerWebSocket<SocketData>;
  /** Session the parked turn belongs to, for routing replies. */
  session?: string;
  resolve: (optionId: string | null) => void;
};

/**
 * Permission requests waiting for an answer. This has to live outside the socket
 * because the reply arrives on its own short-lived connection — the streaming
 * socket is parked inside the ACP turn and cannot answer itself.
 */
const pendingPermissions = new Map<number, PendingPermission>();
let permissionSeq = 0;

/**
 * The socket that owns each session's current turn. A CLI turn that asks for
 * approval reaches the daemon over loopback HTTP (from the MCP server Claude
 * Code spawned) and knows only the session id, so the request is pushed onto
 * the socket that can actually draw a card.
 */
const sessionSockets = new Map<string, Bun.ServerWebSocket<SocketData>>();

/** Answers every outstanding request owned by this socket with "refused". */
function refusePending(ws: Bun.ServerWebSocket<SocketData>) {
  for (const [id, entry] of Array.from(pendingPermissions)) {
    if (entry.socket !== ws) continue;
    pendingPermissions.delete(id);
    entry.resolve(null);
  }
}

/**
 * Applies a permission reply. A reply sent over the streaming connection names
 * its session, so the daemon resolves the socket itself; a reply on a separate
 * short-lived socket can only carry the session id. If no id is given there is
 * exactly one outstanding request, and it is answered. Anything ambiguous is
 * refused quietly (the parked turn times out to "refused") rather than approving
 * a different session's command.
 */
function settlePermission(id: number, optionId: string | null, session?: string): boolean {
  let target = pendingPermissions.get(id);
  // A reply that reaches the daemon with the wrong session for that id is a
  // bug (or a stale client); refusing beats approving someone else's command.
  if (target && session && target.session && target.session !== session) return false;
  if (!target) {
    // Replies from a second socket know only the session; find its parked turn.
    const matches = Array.from(pendingPermissions.entries()).filter(
      ([, entry]) => !session || !entry.session || entry.session === session,
    );
    if (matches.length !== 1) return false;
    [id, target] = matches[0];
  }
  pendingPermissions.delete(id);
  target.resolve(optionId ? String(optionId) : null);
  return true;
}

/**
 * Blocks the calling tool-call until the window answers, then returns the
 * decision object `--permission-prompt-tool` expects. A turn that nobody
 * answers is refused rather than left hanging.
 */
async function handlePermissionRequest(request: Request): Promise<Response> {
  let body: { session?: string; tool?: string; input?: unknown } = {};
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return Response.json({ behavior: "deny", message: "审批请求格式不对，这一条按拒绝处理。" });
  }
  const session = String(body.session ?? "");
  const ws = session ? sessionSockets.get(session) : undefined;
  const title = describeCall(
    String(body.tool ?? "工具"),
    (body.input ?? {}) as Record<string, unknown>,
  );
  if (!ws) {
    return Response.json({
      behavior: "deny",
      message: "AgentDeck 没有连接到这个会话，这一条按拒绝处理。",
    });
  }

  const id = ++permissionSeq;
  const answer = await new Promise<string | null>((resolve) => {
    const settle = (optionId: string | null) => {
      clearTimeout(timer);
      pendingPermissions.delete(id);
      resolve(optionId);
    };
    const timer = setTimeout(() => settle(null), 180_000);
    pendingPermissions.set(id, { socket: ws, session, resolve: settle });
    send(ws, {
      type: "permission",
      id,
      session,
      title,
      kind: "cli",
      options: [
        { optionId: "allow", name: "允许这一条", kind: "allow_once" },
        { optionId: "deny", name: "拒绝", kind: "reject_once" },
      ],
    });
  });

  if (answer === "allow") return Response.json({ behavior: "allow" });
  return Response.json({ behavior: "deny", message: "用户在 AgentDeck 里拒绝了这一步。" });
}

type PromptPayload = {
  type?: string;
  text?: string;
  agent?: string;
  model?: string;
  cwd?: string;
  /** Absolute path of an isolated git worktree to run this turn in. */
  worktree?: string;
  /** Run the CLI without permission prompts (Bash, git, tests). */
  autoApprove?: boolean;
  /** `provider:<id>` agents carry their connection inline or by id. */
  provider?: unknown;
  /** System prompt sent to API-key providers (CLIs ignore it). */
  system?: string;
  /** AgentDeck session id, used to resume an ACP session across turns. */
  session?: string;
};

type Snapshot = {
  sessions?: unknown;
  messages?: unknown;
  /** Session that was open in the window when the snapshot was taken. */
  activeId?: unknown;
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

// A packaged .app started from Finder never sees the login shell's PATH — macOS
// hands GUI processes /usr/bin:/bin:/usr/sbin:/sbin only — so Homebrew, npm,
// pipx and cargo binaries would all look "not installed". Merge the login
// shell's PATH (and the usual toolchain dirs) in before any Bun.which() runs.
function loginShellPath(): string[] {
  if (process.platform === "win32") return [];
  const shell = process.env.SHELL?.trim();
  if (!shell) return [];
  try {
    const proc = Bun.spawnSync({
      cmd: [shell, "-lic", 'printf %s "$PATH"'],
      stdin: "ignore",
      stdout: "pipe",
      stderr: "ignore",
      timeout: 4000,
    });
    const text = (proc.stdout?.toString() || "").trim();
    return text ? text.split(":").filter(Boolean) : [];
  } catch {
    return [];
  }
}

function ensurePath() {
  const home = homedir();
  const sep = process.platform === "win32" ? ";" : ":";
  const platformDirs =
    process.platform === "win32"
      ? [
          join(home, "AppData", "Roaming", "npm"),
          join(home, "AppData", "Local", "Microsoft", "WindowsApps"),
          join(home, ".bun", "bin"),
          join(home, ".cargo", "bin"),
          join(home, ".local", "bin"),
          join(home, "scoop", "shims"),
          "C:\\Program Files\\nodejs",
        ]
      : [
          "/opt/homebrew/bin",
          "/opt/homebrew/sbin",
          "/usr/local/bin",
          "/usr/local/sbin",
          join(home, ".local/bin"),
          join(home, ".bun/bin"),
          join(home, ".cargo/bin"),
          join(home, ".volta/bin"),
          join(home, ".npm-global/bin"),
          join(home, "bin"),
          "/usr/bin",
          "/bin",
          "/usr/sbin",
          "/sbin",
        ];
  const candidates = [
    ...(process.env.PATH?.split(sep) ?? []),
    ...platformDirs,
    ...loginShellPath(),
  ];
  const merged: string[] = [];
  for (const dir of candidates) {
    if (dir && !merged.includes(dir)) merged.push(dir);
  }
  process.env.PATH = merged.join(sep);
}
ensurePath();

// Bun.which() reads PATH once at startup, so the augmented value has to be
// handed to it explicitly on every lookup.
const SEARCH_PATH = process.env.PATH ?? "";

/** npm and friends install shims, not binaries, on Windows. */
function binaryCandidates(name: string) {
  return IS_WINDOWS ? [name, `${name}.exe`, `${name}.cmd`, `${name}.bat`] : [name];
}

/** Absolute path of a CLI, or null when it is not on PATH. */
function resolveBinary(name: string): string | null {
  for (const candidate of binaryCandidates(name)) {
    const found = Bun.which(candidate, { PATH: SEARCH_PATH });
    if (found) return found;
  }
  return null;
}

const execArgv = execArgvShared;

// Where the snapshot lives, per platform convention. Earlier builds hardcoded
// the macOS path, which left Windows and Linux with no writable directory.
function appDataDir() {
  // Escape hatch for tests and for running a second, isolated deck: everything
  // writable (db, worktrees, mcp config) hangs off this one directory.
  const override = process.env.AGENTD_DATA?.trim();
  if (override) return override;
  if (process.platform === "darwin") {
    return join(homedir(), "Library", "Application Support", "AgentDeck");
  }
  if (process.platform === "win32") {
    const base = process.env.APPDATA?.trim() || join(homedir(), "AppData", "Roaming");
    return join(base, "AgentDeck");
  }
  const base = process.env.XDG_DATA_HOME?.trim() || join(homedir(), ".local", "share");
  return join(base, "AgentDeck");
}

const dbPath = process.env.AGENTD_DB ?? join(appDataDir(), "agentdeck.db");

/**
 * One daemon per database.
 *
 * Two daemons would each keep their own picture of the snapshot and the last
 * writer would silently win, which looks like lost sessions. The window only
 * ever talks to the daemon its own app started, so a second one is a leftover:
 * exit and leave the database to the live owner. The lock is a pid file, so a
 * crashed daemon is detected instead of blocking the next launch.
 */
const lockPath = `${dbPath}.lock`;

function claimDatabase(): boolean {
  for (let attempt = 0; attempt < 12; attempt += 1) {
    try {
      writeFileSync(lockPath, String(process.pid), { flag: "wx" });
      return true;
    } catch {
      try {
        const owner = Number(readFileSync(lockPath, "utf8").trim());
        let alive = false;
        if (owner > 1) {
          try {
            process.kill(owner, 0);
            alive = true;
          } catch {
            alive = false;
          }
        }
        if (!alive) {
          rmSync(lockPath, { force: true });
          continue;
        }
        // A dev rebuild replaces the window before its daemon notices: give
        // that daemon its 1.5s watchdog window to exit on its own.
        Bun.sleepSync(500);
      } catch {
        /* the lock vanished between open and read; retry */
      }
    }
  }
  return false;
}

if (!claimDatabase()) {
  console.error("agentd: another daemon already owns", dbPath);
  process.exit(0);
}

/** Drop the lock on the way out, so a clean exit never looks like a crash. */
function releaseDatabase() {
  try {
    if (readFileSync(lockPath, "utf8").trim() === String(process.pid)) {
      rmSync(lockPath, { force: true });
    }
  } catch {
    /* already gone */
  }
}

process.on("exit", releaseDatabase);
process.on("SIGTERM", () => process.exit(0));
process.on("SIGINT", () => process.exit(0));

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

// API keys live outside the session snapshot on purpose: the snapshot is a
// rebuildable UI cache that the window rewrites every 700 ms, and a provider
// key is a credential the user typed once. A separate row keeps keys out of
// anything that later exports sessions.
/** Reads the persisted blob without the keys the keychain owns. */
function readSettingsRow(): Settings {
  if (!db) return emptySettings();
  try {
    db.run(
      "CREATE TABLE IF NOT EXISTS settings (id INTEGER PRIMARY KEY CHECK (id = 1), json TEXT NOT NULL, updated_at TEXT NOT NULL)",
    );
    const row = db.query("SELECT json FROM settings WHERE id = 1").get() as { json: string } | null;
    return row ? normalizeSettings(JSON.parse(row.json)) : emptySettings();
  } catch {
    return emptySettings();
  }
}

/** Fills keys back from the keychain so callers always see a complete provider. */
function withSecrets(settings: Settings): Settings {
  for (const provider of settings.providers) {
    if (!provider.apiKey) {
      const stored = secretGet(provider.id);
      if (stored) {
        provider.apiKey = stored;
        provider.hasKey = true;
      }
    }
  }
  return settings;
}

function loadSettings(): Settings {
  return withSecrets(readSettingsRow());
}

function saveSettings(raw: unknown): Settings {
  const settings = normalizeSettings(raw);
  // Providers the user removed this round: their keychain items go with them.
  const stale = new Set(readSettingsRow().providers.map((provider) => provider.id));

  for (const provider of settings.providers) {
    stale.delete(provider.id);
    if (provider.apiKey) {
      // Move the key out of the blob; if the keychain refuses, keep it inline
      // so the provider still works and the blob stays honest about it.
      if (secretSet(provider.id, provider.apiKey)) {
        provider.apiKey = "";
        provider.hasKey = true;
      }
    } else if (secretGet(provider.id)) {
      provider.hasKey = true;
    }
  }
  for (const gone of stale) secretDelete(gone);

  if (db) {
    db.run(
      "INSERT INTO settings (id, json, updated_at) VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE SET json = excluded.json, updated_at = excluded.updated_at",
      [JSON.stringify(settings), new Date().toISOString()],
    );
  }
  // The window edits keys, so it gets them back; only the row omits them.
  return withSecrets(settings);
}

/** Resolves the provider a prompt names, preferring the inline copy (the
 *  window always has the freshest key) over the saved default. */
function resolveProvider(agent: string, inline: unknown): ProviderConfig | null {
  const id = agent.startsWith("provider:") ? agent.slice("provider:".length) : "";
  if (!id) return null;
  if (inline) {
    const parsed = normalizeSettings({ providers: [inline] }).providers[0];
    if (parsed && parsed.id === id) {
      // The window only holds the key it typed this session; after a restart
      // it sends the provider without one, so fall back to the keychain.
      if (!parsed.apiKey) parsed.apiKey = secretGet(id) ?? "";
      if (parsed.apiKey) parsed.hasKey = true;
      return parsed;
    }
  }
  return loadSettings().providers.find((item) => item.id === id) ?? null;
}

function loadSnapshot() {
  if (!db) return null;
  try {
    const row = db.query("SELECT json FROM snapshot WHERE id = 1").get() as { json: string } | null;
    return row ? JSON.parse(row.json) : null;
  } catch {
    return null;
  }
}

function saveSnapshot(snapshot: Snapshot) {
  if (!db) return false;
  // activeId has to survive the round-trip too: without it the window reopens
  // whichever session happens to be first instead of the one being worked on.
  const activeId = typeof snapshot.activeId === "string" ? snapshot.activeId : "";
  const json = JSON.stringify({
    sessions: Array.isArray(snapshot.sessions) ? snapshot.sessions : [],
    messages: snapshot.messages && typeof snapshot.messages === "object" ? snapshot.messages : {},
    ...(activeId ? { activeId } : {}),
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

/** Turns raw CLI stderr/JSON errors into something actionable. */
function explainError(raw: string, label: string) {
  const text = String(raw ?? "").trim();
  // Codex prints this whenever stdin is not a TTY; it is harmless noise.
  const cleaned = text
    .split("\n")
    .filter((line) => !/Reading additional input from stdin/i.test(line))
    .join("\n")
    .trim();
  if (/401|Unauthorized|Missing bearer/i.test(cleaned)) {
    return `${label} 未通过鉴权（401）。先在终端运行对应的 login 命令（如 \`codex login\`）再试。`;
  }
  return cleaned.slice(-500) || "执行器没有返回文本";
}

/**
 * Any payload that belongs to a session: a prompt, a git/worktree query or a
 * snapshot save. `session` is the UI's session id; it is only used to group
 * pending permission requests so a reply is routed to the socket that asked.
 */
type SessionPayload = PromptPayload & {
  session?: string;
  id?: number;
  path?: string;
  branch?: string;
};

/**
 * How to start this same program again. In a release that is the compiled
 * sidecar; under `bun daemon/src/index.ts` the interpreter needs the script
 * path spelled out, or the child would just start a second daemon.
 */
function mcpSelfCommand(): string[] {
  const main = Bun.main;
  if (main && main.endsWith(".ts") && main !== process.execPath) return [process.execPath, main];
  return [process.execPath];
}

/**
 * Writes the throw-away MCP config Claude Code needs for one turn: it starts
 * our binary with --mcp-permission, and that server reaches back here with the
 * session id, the loopback port and the per-launch token.
 */
function writeMcpConfig(session: string): string | null {
  try {
    const dir = join(appDataDir(), "mcp");
    mkdirSync(dir, { recursive: true });
    const path = join(dir, `${session || "turn"}-${Date.now().toString(36)}.json`);
    const [command, ...args] = mcpSelfCommand();
    const config = {
      mcpServers: {
        agentdeck: {
          command,
          args: [...args, "--mcp-permission"],
          env: {
            AGENTD_PERM_URL: `http://127.0.0.1:${server.port}`,
            AGENTD_PERM_TOKEN: token,
            AGENTD_PERM_SESSION: session,
          },
        },
      },
    };
    writeFileSync(path, JSON.stringify(config, null, 2), { mode: 0o600 });
    return path;
  } catch {
    return null;
  }
}

function buildCommand(
  payload: PromptPayload,
  cwd: string,
  /** MCP config that gives this turn a permission prompt channel. */
  permissionConfig?: string | null,
): { args: string[]; label: string } {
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
    // Non-interactive runs cannot answer permission prompts. File edits are
    // always allowed (acceptEdits), but Bash, git and test runs are still
    // refused in that mode, so the deck exposes an explicit opt-in that
    // bypasses the prompt entirely for the turns the user asked for.
    if (payload.autoApprove) {
      args.push("--dangerously-skip-permissions");
    } else if (permissionConfig) {
      // `default` is the only mode that actually asks: 2.1.74 lets acceptEdits
      // run Bash and git on its own, which would skip every card. With the MCP
      // prompt tool in place, anything that needs a decision parks on the
      // window instead of being refused or silently allowed.
      args.push(
        "--permission-mode",
        "default",
        "--mcp-config",
        permissionConfig,
        "--permission-prompt-tool",
        `mcp__agentdeck__${PERMISSION_TOOL}`,
      );
    } else {
      // No prompt channel (config write failed): keep the old safe default
      // rather than blocking a turn nobody can answer.
      args.push("--permission-mode", "acceptEdits");
    }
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

  if (agent === "qoder" || agent === "opencode") {
    // Reached only when the ACP branch above could not resolve a binary.
    throw new Error(`${agent} 走 ACP 通道，但没有找到对应的 CLI。`);
  }

  throw new Error(`未知执行器：${agent}`);
}

type GitFile = { path: string; status: string; additions: number; deletions: number };

/** Cap so a huge dirty tree cannot flood the socket (and the 20MB snapshot). */
const MAX_FILES = Math.max(1, Number(process.env.AGENTD_MAX_FILES) || 1000);

function git(args: string[], cwd: string) {
  try {
    const proc = Bun.spawnSync({
      cmd: execArgv([resolveBinary("git") ?? "git", "-C", cwd, ...args]),
      cwd,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      env: { ...process.env, GIT_OPTIONAL_LOCKS: "0", GIT_PAGER: "cat" },
    });
    return {
      code: proc.exitCode ?? 1,
      out: proc.stdout?.toString() ?? "",
      err: proc.stderr?.toString() ?? "",
    };
  } catch (error) {
    return { code: 1, out: "", err: error instanceof Error ? error.message : String(error) };
  }
}

function countLines(absPath: string) {
  try {
    const stat = statSync(absPath);
    if (!stat.isFile() || stat.size > 2_000_000) return 0;
    const text = readFileSync(absPath, "utf8");
    if (!text) return 0;
    return text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
  } catch {
    return 0;
  }
}

/** Just the checked-out branch, for the env banner (no status cost). */
function currentBranch(cwd: string) {
  const top = git(["rev-parse", "--show-toplevel"], cwd);
  if (top.code !== 0) return null;
  const head = git(["rev-parse", "--abbrev-ref", "HEAD"], top.out.trim());
  return head.code === 0 ? head.out.trim() : null;
}

function gitState(cwd: string) {
  const top = git(["rev-parse", "--show-toplevel"], cwd);
  if (top.code !== 0) {
    return { repo: false, files: [] as GitFile[], error: top.err.trim().slice(0, 300) };
  }
  const root = top.out.trim();
  const head = git(["rev-parse", "--abbrev-ref", "HEAD"], root);
  const branch = head.code === 0 ? head.out.trim() : "HEAD";

  let ahead = 0;
  let behind = 0;
  const upstream = git(["rev-list", "--left-right", "--count", "@{upstream}...HEAD"], root);
  if (upstream.code === 0) {
    const [left, right] = upstream.out.trim().split(/\s+/);
    behind = Number(left) || 0;
    ahead = Number(right) || 0;
  }

  // Working tree against HEAD (staged + unstaged) gives the per-file line counts.
  const stats = new Map<string, { additions: number; deletions: number }>();
  const numstat = git(["diff", "--numstat", "HEAD"], root);
  if (numstat.code === 0) {
    for (const line of numstat.out.split("\n")) {
      if (!line.trim()) continue;
      const [add, del, ...rest] = line.split("\t");
      const file = rest.join("\t");
      if (!file) continue;
      stats.set(file, {
        additions: Number(add) || 0,
        deletions: Number(del) || 0,
      });
    }
  }

  const statusOut = git(["status", "--porcelain=v1", "-z", "--untracked-files=all"], root).out;
  const entries = statusOut.split("\0").filter((item) => item.length > 0);
  const files: GitFile[] = [];
  for (let index = 0; index < entries.length && files.length < MAX_FILES; index += 1) {
    const entry = entries[index];
    const status = entry.slice(0, 2);
    const path = entry.slice(3);
    if (!path) continue;
    // Renames/copies carry the source path in the next NUL-separated token.
    if (status.startsWith("R") || status.startsWith("C")) index += 1;
    const counts = stats.get(path) ?? { additions: 0, deletions: 0 };
    const untracked = status === "??";
    files.push({
      path,
      status: untracked ? "A" : status.trim() || "M",
      additions: untracked ? countLines(join(root, path)) : counts.additions,
      deletions: untracked ? 0 : counts.deletions,
    });
  }

  files.sort((a, b) => a.path.localeCompare(b.path));
  return { repo: true, root, branch, ahead, behind, files };
}

function gitDiff(cwd: string, path: string) {
  const top = git(["rev-parse", "--show-toplevel"], cwd);
  if (top.code !== 0) return { ok: false, error: "当前目录不是 git 仓库" };
  const root = top.out.trim();
  const tracked = git(["ls-files", "--error-unmatch", "--", path], root).code === 0;
  const result = tracked
    ? git(["diff", "HEAD", "--", path], root)
    : git(["diff", "--no-index", "--unified=3", "--", "/dev/null", path], root);
  const patch = result.out;
  if (!patch.trim()) {
    return {
      ok: true,
      path,
      patch: "",
      truncated: false,
      empty: tracked ? "该文件相对 HEAD 没有内容变化（可能只是权限位或已提交）。" : "",
    };
  }
  const limit = 80_000;
  return {
    ok: true,
    path,
    patch: patch.length > limit ? patch.slice(0, limit) : patch,
    truncated: patch.length > limit,
  };
}

/* ------------------------------------------------------------- git worktrees */

type WorktreeCreated =
  { ok: true; path: string; branch: string; repo: string } | { ok: false; error: string };

// Two tasks can start in the same second; a plain timestamp would make the
// second `git worktree add -b` collide on the branch name and silently fall
// back to the shared workspace, which defeats the isolation.
let worktreeSeq = 0;

/** One throwaway branch + checkout per run, so a turn never lands straight on main. */
function worktreeCreate(cwd: string): WorktreeCreated {
  const top = git(["rev-parse", "--show-toplevel"], cwd);
  if (top.code !== 0) return { ok: false, error: "当前工作区不是 git 仓库，无法创建隔离工作树。" };
  const repo = top.out.trim();
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
  const slug = `run-${stamp}-${(++worktreeSeq).toString(36)}${crypto.randomUUID().slice(0, 3)}`;
  const branch = `agentdeck/${slug}`;
  // Kept outside the repo on purpose: a checkout inside the tree makes Vite and
  // tsc watchers fire on every copy of index.html / tsconfig.json, which forces a
  // full page reload in dev and wipes the UI state that just opened the worktree.
  const path = join(appDataDir(), "worktrees", `${basename(repo)}-${slug}`);
  mkdirSync(dirname(path), { recursive: true });
  const add = git(["worktree", "add", "-b", branch, path, "HEAD"], repo);
  if (add.code !== 0) {
    return { ok: false, error: add.err.trim().slice(0, 400) || "git worktree add 失败" };
  }
  return { ok: true, path, branch, repo };
}

function worktreeRemove(cwd: string, path: string, branch?: string) {
  if (!path.trim()) return { ok: false, error: "缺少 path" };
  // Never throw away uncommitted work: leaving a dirty tree would delete every
  // edit the run made. The user commits/discards first, or keeps working there.
  const dirty = git(["status", "--porcelain"], path);
  if (dirty.code === 0) {
    const changed = dirty.out.split("\n").filter((line) => line.trim()).length;
    if (changed > 0) {
      return {
        ok: false,
        error: `工作树里还有 ${changed} 个未提交的改动（${path}）。先提交或丢弃，再退出隔离。`,
      };
    }
  }
  const rm = git(["worktree", "remove", "--force", path], cwd);
  git(["worktree", "prune"], cwd);
  if (branch && branch.startsWith("agentdeck/")) git(["branch", "-D", branch], cwd);
  if (rm.code !== 0)
    return { ok: false, error: rm.err.trim().slice(0, 400) || "git worktree remove 失败" };
  return { ok: true };
}

/** Where an agent turn should actually run for a session. */
function sessionCwd(requested: string | undefined, worktree: string | undefined) {
  const tree = worktree?.trim();
  if (tree) return tree;
  return requested?.trim() || workspace;
}

/* ------------------------------------------------------- executor detection */

type DetectedAgent = {
  id: string;
  name: string;
  binary: string;
  found: boolean;
  path: string | null;
  version: string | null;
  /** agentd has a working adapter for this executor. */
  wired: boolean;
  /** adapter was verified end to end against a live CLI. */
  tested: boolean;
  /** Whether the CLI itself is authenticated; "unknown" means it has no probe. */
  auth: "ok" | "missing" | "unknown";
  note?: string;
};

const AGENT_PROBES: {
  id: string;
  name: string;
  binary: string;
  alternate?: string;
  wired: boolean;
  tested: boolean;
  /** Args that report login state without opening a browser. */
  authArgs?: string[];
}[] = [
  { id: "claude", name: "Claude Code", binary: "claude", wired: true, tested: true },
  {
    id: "codex",
    name: "Codex",
    binary: "codex",
    wired: true,
    tested: false,
    authArgs: ["login", "status"],
  },
  { id: "cursor", name: "Cursor Agent", binary: "cursor-agent", wired: true, tested: false },
  {
    id: "qoder",
    name: "Qoder",
    binary: "qoderclicn",
    alternate: "qoder",
    wired: true,
    tested: false,
  },
  { id: "opencode", name: "OpenCode", binary: "opencode", wired: true, tested: false },
];

// Agents that speak ACP instead of one-shot CLI flags. The daemon starts the
// binary, handshakes over stdio and drives a turn with session/prompt, so a
// permission request can be answered instead of silently refused.
const ACP_AGENTS: Record<string, { bin: string; args: string[]; label: string }> = {
  qoder: { bin: "qoderclicn", args: ["--acp"], label: "Qoder (ACP)" },
  opencode: { bin: "opencode", args: ["acp"], label: "OpenCode (ACP)" },
};

// Every ACP turn spawns a fresh agent process, so the only way to keep one
// conversation is to hand the previous sessionId back through session/load.
// Keyed by deck session + executor + cwd: a worktree turn is a different cwd.
const acpSessions = new Map<string, string>();

function readVersion(binaryPath: string) {
  try {
    const proc = Bun.spawnSync({
      cmd: [binaryPath, "--version"],
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      timeout: 4000,
    });
    const text = (proc.stdout?.toString() || proc.stderr?.toString() || "").trim();
    const first = text.split("\n")[0]?.trim() ?? "";
    return first ? first.slice(0, 80) : null;
  } catch {
    return null;
  }
}

function readAuth(binaryPath: string, authArgs?: string[]): "ok" | "missing" | "unknown" {
  if (!authArgs) return "unknown";
  try {
    const proc = Bun.spawnSync({
      cmd: [binaryPath, ...authArgs],
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      timeout: 4000,
    });
    const text = (proc.stdout?.toString() || "") + (proc.stderr?.toString() || "");
    if (/not logged in|unauthenticated|not signed in/i.test(text)) return "missing";
    if (/logged in|authenticated|signed in/i.test(text)) return "ok";
    return "unknown";
  } catch {
    return "unknown";
  }
}

function probeAgent(probe: (typeof AGENT_PROBES)[number]): DetectedAgent {
  // Test hook: AGENTD_BIN_OPENCODE=/path/to/fake lets a mock ACP agent stand
  // in for a CLI that is not installed on this machine.
  const override = process.env[`AGENTD_BIN_${probe.id.toUpperCase()}`]?.trim();
  const resolved =
    override ||
    resolveBinary(probe.binary) ||
    (probe.alternate ? resolveBinary(probe.alternate) : null);
  if (!resolved) {
    return {
      id: probe.id,
      name: probe.name,
      binary: probe.binary,
      found: false,
      path: null,
      version: null,
      wired: probe.wired,
      tested: probe.tested,
      auth: "unknown",
    };
  }
  return {
    id: probe.id,
    name: probe.name,
    binary: probe.binary,
    found: true,
    path: resolved,
    version: readVersion(resolved),
    wired: probe.wired,
    tested: probe.tested,
    auth: readAuth(resolved, probe.authArgs),
    note: probe.wired ? undefined : "ACP 适配器未接入",
  };
}

async function detectAgents() {
  // Probing spawns `<cli> --version` (and a login check), so run the five in
  // parallel: a serial pass cost ~2s per poll on a loaded machine.
  const agents: DetectedAgent[] = await Promise.all(AGENT_PROBES.map((probe) => probeAgent(probe)));
  return {
    agents,
    env: {
      user: (() => {
        try {
          return userInfo().username;
        } catch {
          return process.env.USER ?? "you";
        }
      })(),
      host: hostname(),
      workspace,
      workspaceName: basename(workspace),
      cwd: workspace,
      // Real branch instead of a hardcoded "main" in the composer footer.
      branch: currentBranch(workspace),
      version: VERSION,
    },
  };
}

let agentCache: { at: number; value: Awaited<ReturnType<typeof detectAgents>> } | null = null;

/** Probes share one in-flight result, so concurrent callers do not re-probe. */
function detectAgentsCached() {
  const now = Date.now();
  if (agentCache && now - agentCache.at < 5000) return Promise.resolve(agentCache.value);
  return detectAgents().then((value) => {
    agentCache = { at: Date.now(), value };
    return value;
  });
}

/** Detection plus the API-key providers the user configured (never the keys). */
async function detectionWithProviders() {
  const detection = await detectAgentsCached();
  const providers = loadSettings().providers.map((provider) => ({
    id: provider.id,
    name: provider.name,
    protocol: provider.protocol,
    baseUrl: provider.baseUrl,
    models: provider.models,
    defaultModel: provider.defaultModel,
    color: provider.color,
    hasKey: Boolean(provider.apiKey),
  }));
  return { ...detection, providers };
}

// ---------------------------------------------------------------------------
// Task orchestration
//
// A goal becomes a handful of tasks; each task runs in its own worktree on
// whichever installed agent is free. The scheduler itself lives in
// orchestrator.ts and knows nothing about processes, so everything that needs
// a CLI (planning prompt, argv, worktree, cancel) is wired up here.
// ---------------------------------------------------------------------------

/** Sockets that subscribed to task progress, for the push updates below. */
const taskListeners = new Set<Bun.ServerWebSocket<SocketData>>();

/** Agents whose CLI can be driven headlessly today (ACP agents are per-turn). */
const CLI_TASK_AGENTS = new Set(["claude", "codex", "cursor"]);

function loadTasks(): Task[] {
  if (!db) return [];
  try {
    db.run(
      "CREATE TABLE IF NOT EXISTS tasks (id INTEGER PRIMARY KEY CHECK (id = 1), json TEXT NOT NULL, updated_at TEXT NOT NULL)",
    );
    const row = db.query("SELECT json FROM tasks WHERE id = 1").get() as { json: string } | null;
    return row ? (JSON.parse(row.json) as Task[]) : [];
  } catch {
    return [];
  }
}

function saveTasks(tasks: Task[]) {
  if (!db) return;
  try {
    db.run(
      "INSERT INTO tasks (id, json, updated_at) VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE SET json = excluded.json, updated_at = excluded.updated_at",
      [JSON.stringify(tasks), new Date().toISOString()],
    );
  } catch (error) {
    console.error("agentd: could not save tasks", error);
  }
}

async function taskAgents(): Promise<AgentRef[]> {
  const detection = await detectionWithProviders();
  return detection.agents
    .filter(
      (agent) =>
        agent.found && agent.wired && agent.auth !== "missing" && CLI_TASK_AGENTS.has(agent.id),
    )
    .map((agent) => ({
      id: agent.id,
      label: agent.version ? `${agent.name} ${agent.version}` : agent.name,
    }));
}

function planPrompt(goal: string) {
  return [
    "你是 AgentDeck 的任务规划器。",
    "把下面的目标拆成 1-6 个可以独立执行的任务，每个任务会交给一个执行器单独跑、各自在自己的工作树里。",
    "只输出 JSON 数组，不要解释，不要 Markdown 代码块：",
    '[{"title":"30 字以内的短标题","detail":"给执行器的完整指令，写清上下文和验收标准"}]',
    "AGENTD_PLAN_V1",
    "",
    "目标：",
    goal,
  ].join("\n");
}

function taskPrompt(task: Task) {
  return [
    "你在 AgentDeck 里负责一个任务，独立完成它并给出结论。",
    `总目标：${task.goal}`,
    `任务：${task.title}`,
    task.detail,
    "完成后用几句话说明改了什么、怎么验证的。",
  ].join("\n\n");
}

/** Absolute binary for an agent, honoring the AGENTD_BIN_<AGENT> test hook. */
function cliArgv(agentId: string, args: string[]): string[] {
  const override = process.env[`AGENTD_BIN_${agentId.toUpperCase()}`]?.trim();
  const head = override || resolveBinary(args[0]) || args[0];
  return execArgv([head, ...args.slice(1)]);
}

async function planGoal(goal: string): Promise<PlanItem[]> {
  const agents = await taskAgents();
  if (!agents.length) {
    throw new Error("本机没有可用执行器：需要已安装、已登录的 claude / codex / cursor-agent");
  }
  // Prefer the strongest planner we have, then fall back to whatever is there.
  const planner =
    ["claude", "codex", "cursor"]
      .map((id) => agents.find((agent) => agent.id === id))
      .find(Boolean) ?? agents[0];
  const command = buildCommand(
    { agent: planner.id, text: planPrompt(goal), autoApprove: true } as PromptPayload,
    workspace,
  );
  const result = await runCliTurn({
    argv: cliArgv(planner.id, command.args),
    label: planner.label,
    cwd: workspace,
    timeoutMs: 180_000,
  });
  if (result.error) throw new Error(result.error);
  return parsePlan(result.text);
}

const orchestrator = new Orchestrator({
  agents: taskAgents,
  plan: planGoal,
  onChange: () => {
    const tasks = orchestrator.list();
    saveTasks(tasks);
    const message = JSON.stringify({
      type: "tasks",
      tasks,
      planning: orchestrator.planning,
    });
    for (const socket of taskListeners) {
      try {
        socket.send(message);
      } catch {
        taskListeners.delete(socket);
      }
    }
  },
  run: async (task, agent, signal) => {
    // Every task gets its own worktree, so two agents running at once cannot
    // edit each other's files. A failed worktree falls back to the workspace.
    const tree = worktreeCreate(workspace);
    if (tree.ok) task.worktree = { path: tree.path, branch: tree.branch };
    const cwd = tree.ok ? tree.path : workspace;
    const command = buildCommand(
      { agent: agent.id, text: taskPrompt(task), autoApprove: true } as PromptPayload,
      cwd,
    );
    try {
      const result = await runCliTurn({
        argv: cliArgv(agent.id, command.args),
        label: agent.label,
        cwd,
        signal,
        timeoutMs: 30 * 60_000,
      });
      return { text: result.text, error: result.error };
    } finally {
      // A cancelled task should not leave a checkout behind. worktreeRemove
      // refuses a dirty tree, so unfinished edits stay recoverable.
      if (signal.aborted && task.worktree) {
        worktreeRemove(workspace, task.worktree.path, task.worktree.branch);
      }
    }
  },
});

orchestrator.load(loadTasks());

/**
 * Merge one finished task branch back into the workspace. Conflicts abort the
 * merge rather than leaving the user mid-merge with no UI to resolve it.
 */
function mergeTask(id: string): { ok: boolean; error?: string } {
  const task = orchestrator.list().find((item) => item.id === id);
  if (!task) return { ok: false, error: "没有这个任务" };
  if (task.status !== "done") return { ok: false, error: "只有已完成的任务可以合并" };
  if (task.merged) return { ok: false, error: "这个任务已经合并过了" };
  if (!task.worktree) return { ok: false, error: "这个任务没有工作树，没有可合并的分支" };

  const dirty = git(["status", "--porcelain"], workspace);
  if (dirty.code === 0 && dirty.out.trim()) {
    return { ok: false, error: "主工作区还有未提交改动，先提交或暂存，再合并任务分支。" };
  }

  const branch = task.worktree.branch;
  const merge = git(
    ["merge", "--no-ff", "-m", `merge ${branch}（AgentDeck 任务：${task.title}）`, branch],
    workspace,
  );
  if (merge.code !== 0) {
    git(["merge", "--abort"], workspace);
    return { ok: false, error: merge.err.trim().slice(0, 400) || "合并冲突，已回滚" };
  }

  // The branch is in; the checkout is disposable now unless it still holds
  // uncommitted work (worktreeRemove refuses a dirty tree).
  const removed = worktreeRemove(workspace, task.worktree.path, branch);
  task.merged = true;
  // Only drop the branch from the row when it is really gone; a dirty tree
  // survives the removal, and the row should keep pointing at those edits.
  if (removed.ok) task.worktree = undefined;
  orchestrator.touch();
  return { ok: true };
}

const server = Bun.serve<SocketData>({
  hostname: "127.0.0.1",
  port,
  fetch(request, srv) {
    const url = new URL(request.url);
    if (url.pathname === "/health") {
      return Response.json({ ok: true, pid: process.pid, version: VERSION, db: Boolean(db) });
    }

    const supplied =
      url.searchParams.get("token") ??
      request.headers.get("authorization")?.replace(/^Bearer\s+/i, "");

    if (supplied !== token) {
      return new Response("unauthorized", { status: 401 });
    }

    if (url.pathname === "/permission" && request.method === "POST") {
      return handlePermissionRequest(request);
    }

    if (url.pathname === "/state") {
      return Response.json({ snapshot: loadSnapshot() });
    }

    if (url.pathname === "/git") {
      const cwd = url.searchParams.get("cwd")?.trim() || workspace;
      return Response.json(gitState(cwd));
    }

    if (url.pathname === "/agents") {
      return detectionWithProviders().then((detection) => Response.json(detection));
    }

    if (url.pathname === "/git/diff") {
      const cwd = url.searchParams.get("cwd")?.trim() || workspace;
      const path = url.searchParams.get("path")?.trim();
      if (!path) return Response.json({ ok: false, error: "缺少 path" }, { status: 400 });
      return Response.json(gitDiff(cwd, path));
    }

    if (srv.upgrade(request, { data: { authed: true } })) return;

    return new Response("websocket upgrade required", { status: 426 });
  },
  websocket: {
    open(ws) {
      send(ws, { type: "ready", version: VERSION, db: Boolean(db) });
    },
    async message(ws, raw) {
      let payload: { type?: string } & SessionPayload & Snapshot;
      try {
        payload = JSON.parse(String(raw));
      } catch {
        send(ws, { type: "error", message: "invalid json" });
        return;
      }

      // Every connection belongs to one UI session; remember it so a permission
      // reply can be matched to the parked turn even if ids restart, and so a
      // CLI turn's MCP prompt tool can find the socket to draw a card on.
      if (payload.session) {
        ws.data.owner = String(payload.session);
        sessionSockets.set(ws.data.owner, ws);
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

      if (payload.type === "agents") {
        try {
          const detection = await detectionWithProviders();
          send(ws, { type: "agents", ...detection });
        } catch (error) {
          send(ws, {
            type: "agents",
            agents: [],
            providers: [],
            env: null,
            error: error instanceof Error ? error.message : String(error),
          });
        }
        return;
      }

      if (payload.type === "tasks") {
        // Register for push updates before answering, so a task that finishes
        // between the snapshot and the reply is not missed.
        taskListeners.add(ws);
        send(ws, { type: "tasks", tasks: orchestrator.list(), planning: orchestrator.planning });
        return;
      }

      if (payload.type === "orchestrate") {
        const goal = String((payload as { goal?: string }).goal ?? "");
        const autoApprove = (payload as { autoApprove?: boolean }).autoApprove === true;
        const result = await orchestrator.start(goal, { autoApprove });
        send(ws, {
          type: "orchestrate-result",
          ...result,
          tasks: orchestrator.list(),
          planning: orchestrator.planning,
        });
        return;
      }

      if (payload.type === "task-cancel") {
        const id = String((payload as { id?: string }).id ?? "");
        const result = orchestrator.cancel(id);
        send(ws, { type: "task-cancel-result", ...result, tasks: orchestrator.list() });
        return;
      }

      if (payload.type === "task-merge") {
        const id = String((payload as { id?: string }).id ?? "");
        const result = mergeTask(id);
        send(ws, { type: "task-merge-result", ...result, tasks: orchestrator.list() });
        return;
      }
      if (payload.type === "task-discard") {
        const id = String((payload as { id?: string }).id ?? "");
        const task = orchestrator.list().find((item) => item.id === id);
        if (!task) {
          send(ws, { type: "task-discard-result", ok: false, error: "没有这个任务" });
          return;
        }
        if (!task.worktree) {
          send(ws, {
            type: "task-discard-result",
            ok: false,
            error: "这个任务没有留下工作树",
            tasks: orchestrator.list(),
          });
          return;
        }
        // A failed run keeps its checkout so the edits stay inspectable; this
        // is the way out when the user decides they are not worth keeping.
        const removed = worktreeRemove(workspace, task.worktree.path, task.worktree.branch);
        if (!removed.ok) {
          send(ws, {
            type: "task-discard-result",
            ok: false,
            error: removed.error,
            tasks: orchestrator.list(),
          });
          return;
        }
        task.worktree = undefined;
        orchestrator.touch();
        send(ws, { type: "task-discard-result", ok: true, tasks: orchestrator.list() });
        return;
      }
      if (payload.type === "tasks-clear") {
        const result = orchestrator.clear();
        send(ws, {
          type: "tasks",
          tasks: orchestrator.list(),
          planning: orchestrator.planning,
          ...result,
        });
        return;
      }
      if (payload.type === "git") {
        const cwd = (payload as { cwd?: string }).cwd?.trim() || workspace;
        try {
          send(ws, { type: "git-state", state: gitState(cwd) });
        } catch (error) {
          send(ws, {
            type: "git-state",
            state: {
              repo: false,
              files: [],
              error: error instanceof Error ? error.message : String(error),
            },
          });
        }
        return;
      }

      if (payload.type === "history") {
        const cwd = (payload as { cwd?: string }).cwd?.trim() || workspace;
        try {
          send(ws, { type: "history", sessions: listHistory(cwd) });
        } catch (error) {
          send(ws, {
            type: "history",
            sessions: [],
            error: error instanceof Error ? error.message : String(error),
          });
        }
        return;
      }

      if (payload.type === "history-import") {
        const id = String((payload as { id?: string }).id ?? "");
        try {
          const thread = id ? readHistory(id) : null;
          send(ws, {
            type: "history-imported",
            thread,
            error: thread ? undefined : "找不到这条历史记录，可能已被对应的 CLI 清理。",
          });
        } catch (error) {
          send(ws, {
            type: "history-imported",
            thread: null,
            error: error instanceof Error ? error.message : String(error),
          });
        }
        return;
      }

      if (payload.type === "git-diff") {
        const cwd = (payload as { cwd?: string }).cwd?.trim() || workspace;
        const path = String((payload as { path?: string }).path ?? "");
        try {
          send(ws, {
            type: "git-diff",
            diff: path ? gitDiff(cwd, path) : { ok: false, error: "缺少 path" },
          });
        } catch (error) {
          send(ws, {
            type: "git-diff",
            diff: {
              ok: false,
              patch: "",
              truncated: false,
              error: error instanceof Error ? error.message : String(error),
            },
          });
        }
        return;
      }

      if (payload.type === "worktree-create") {
        const cwd = (payload as { cwd?: string }).cwd?.trim() || workspace;
        try {
          send(ws, { type: "worktree", result: worktreeCreate(cwd) });
        } catch (error) {
          send(ws, {
            type: "worktree",
            result: { ok: false, error: error instanceof Error ? error.message : String(error) },
          });
        }
        return;
      }

      if (payload.type === "worktree-remove") {
        const cwd = (payload as { cwd?: string }).cwd?.trim() || workspace;
        const path = String((payload as { path?: string }).path ?? "");
        const branch = String((payload as { branch?: string }).branch ?? "");
        try {
          send(ws, { type: "worktree-removed", result: worktreeRemove(cwd, path, branch) });
        } catch (error) {
          send(ws, {
            type: "worktree-removed",
            result: { ok: false, error: error instanceof Error ? error.message : String(error) },
          });
        }
        return;
      }

      if (payload.type === "settings-get") {
        send(ws, { type: "settings", settings: loadSettings() });
        return;
      }

      if (payload.type === "settings-save") {
        try {
          const settings = saveSettings((payload as { settings?: unknown }).settings);
          send(ws, { type: "settings", settings });
        } catch (error) {
          send(ws, {
            type: "settings",
            settings: loadSettings(),
            error: error instanceof Error ? error.message : String(error),
          });
        }
        return;
      }

      if (payload.type === "provider-models") {
        try {
          const provider = resolveProvider(
            `provider:${String((payload as { provider?: { id?: string } }).provider?.id ?? "")}`,
            (payload as { provider?: unknown }).provider,
          );
          if (!provider) throw new Error("找不到这个供应商的配置");
          send(ws, {
            type: "provider-models",
            id: provider.id,
            models: await listModels(provider),
          });
        } catch (error) {
          send(ws, {
            type: "provider-models",
            id: String((payload as { provider?: { id?: string } }).provider?.id ?? ""),
            models: [],
            error: error instanceof Error ? error.message : String(error),
          });
        }
        return;
      }

      if (payload.type === "permission-reply") {
        const id = Number(payload.id);
        const optionId = (payload as { optionId?: string | null }).optionId ?? null;
        const answered = settlePermission(id, optionId, payload.session);
        send(ws, { type: "permission-ack", id, answered });
        return;
      }

      if (payload.type === "cancel") {
        refusePending(ws);
        if (ws.data.abort) {
          const abort = ws.data.abort;
          ws.data.abort = undefined;
          ws.data.cancelled = true;
          abort.abort();
          send(ws, { type: "done", cancelled: true });
          return;
        }
        if (ws.data.acp) {
          const acp = ws.data.acp;
          ws.data.acp = undefined;
          ws.data.cancelled = true;
          void acp.cancel().finally(() => acp.kill());
          send(ws, { type: "done", cancelled: true });
          return;
        }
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

      if (ws.data.child || ws.data.acp || ws.data.abort) {
        send(ws, { type: "error", message: "这个连接上已经有一个任务在运行" });
        return;
      }

      // A session pinned to a worktree runs there; otherwise the workspace root.
      const cwd = sessionCwd(payload.cwd, (payload as { worktree?: string }).worktree);
      ws.data.cancelled = false;

      // API-key providers: no process to spawn, just one HTTPS request. It has
      // no local tools, so it is a chat backend rather than a coding agent —
      // the prompt is the same composed transcript the CLIs receive.
      const agentName = (payload.agent ?? "").toLowerCase();
      if (agentName.startsWith("provider:") || (payload as { provider?: unknown }).provider) {
        const provider = resolveProvider(
          String(payload.agent ?? ""),
          (payload as { provider?: unknown }).provider,
        );
        if (!provider) {
          send(ws, { type: "error", message: "找不到这个供应商的配置，先在设置里重新保存一次。" });
          return;
        }
        const model = String(payload.model ?? "").trim() || provider.defaultModel;
        const controller = new AbortController();
        ws.data.abort = controller;
        send(ws, { type: "started", agent: `${provider.name} · ${model}`, cwd });
        send(ws, { type: "meta", model, cwd });
        let streamed = false;
        try {
          await runProviderTurn(
            {
              provider,
              model,
              prompt: String(payload.text ?? ""),
              system: payload.system,
              signal: controller.signal,
            },
            {
              onText: (text) => {
                streamed = true;
                send(ws, { type: "chunk", text });
              },
            },
          );
          if (ws.data.cancelled) return;
          if (!streamed) send(ws, { type: "error", message: `${provider.name} 没有返回文本` });
          else send(ws, { type: "done", stopReason: "end_turn" });
        } catch (error) {
          if (!ws.data.cancelled) {
            const message = error instanceof Error ? error.message : String(error);
            send(ws, { type: "error", message: `${provider.name}：${message}` });
          }
        } finally {
          if (ws.data.abort === controller) ws.data.abort = undefined;
        }
        return;
      }

      const acpSpec = ACP_AGENTS[(payload.agent ?? "").toLowerCase()];
      if (acpSpec) {
        const override = process.env[`AGENTD_BIN_${(payload.agent ?? "").toUpperCase()}`]?.trim();
        const bin = override || resolveBinary(acpSpec.bin);
        if (!bin) {
          send(ws, {
            type: "error",
            message: `没有找到 ${acpSpec.bin}。装好之后它通过 ACP 接入，不需要额外的适配代码。`,
          });
          return;
        }

        send(ws, { type: "started", agent: acpSpec.label, cwd });
        let streamed = false;
        const client = AcpClient.start(bin, acpSpec.args, cwd, {
          onText: (text) => {
            streamed = true;
            send(ws, { type: "chunk", text });
          },
          onMeta: (info) => {
            if (info.model) send(ws, { type: "meta", model: info.model, cwd });
          },
          onTool: (title) => {
            streamed = true;
            send(ws, { type: "chunk", text: `\n\n· 工具调用：${title}\n` });
          },
          onPermission: async (request) => {
            if (payload.autoApprove) {
              const allow =
                request.options.find((option) => option.kind?.startsWith("allow")) ??
                request.options[0];
              send(ws, { type: "chunk", text: `\n\n✓ 自动批准：${request.title}\n` });
              return allow?.optionId ?? null;
            }

            // ACP is the only channel where a decision can reach the agent in the
            // middle of a turn, so an unanswered request goes to the window and
            // waits; the turn stays parked until the user picks something.
            const id = ++permissionSeq;
            const options = request.options.map((option) => ({
              optionId: option.optionId,
              name: option.name,
              kind: option.kind ?? "",
            }));
            const answer = await new Promise<string | null>((resolve) => {
              const settle = (optionId: string | null) => {
                clearTimeout(timer);
                pendingPermissions.delete(id);
                resolve(optionId);
              };
              // Nobody answers (window closed, user walked away): refuse rather
              // than hang the turn forever.
              const timer = setTimeout(() => settle(null), 180_000);
              pendingPermissions.set(id, { socket: ws, session: ws.data.owner, resolve: settle });
              send(ws, {
                type: "permission",
                id,
                session: ws.data.owner,
                title: request.title,
                kind: request.kind ?? "",
                options,
              });
            });

            if (ws.data.cancelled) return null;
            send(ws, {
              type: "chunk",
              text: answer
                ? `\n\n✓ 已允许：${request.title}\n`
                : `\n\n⚠️ 已拒绝：${request.title}\n`,
            });
            return answer;
          },
        });
        ws.data.acp = client;

        const cacheKey = [payload.session ?? ws.data.owner ?? "", acpSpec.label, cwd].join("|");
        const previous = acpSessions.get(cacheKey);

        try {
          const { resumed } = await client.handshake(cwd, previous);
          if (previous && !resumed) {
            // Honest signal: the agent no longer knows that session, so this
            // turn starts without the earlier ACP context.
            send(ws, {
              type: "chunk",
              text: "\n\n· 上一轮的 ACP 会话已不存在，这一轮新开了一个。\n",
            });
          }
          if (client.sessionId) acpSessions.set(cacheKey, client.sessionId);
          const stop = await client.prompt(String(payload.text ?? ""));
          if (ws.data.cancelled) return;
          if (!streamed) {
            send(ws, {
              type: "error",
              message: `${acpSpec.label} 没有返回文本（stopReason=${stop}）`,
            });
          } else {
            send(ws, { type: "done", stopReason: stop });
          }
        } catch (error) {
          if (!ws.data.cancelled) {
            send(ws, {
              type: "error",
              message: error instanceof Error ? error.message : String(error),
            });
          }
        } finally {
          if (ws.data.acp === client) ws.data.acp = undefined;
          client.kill();
        }
        return;
      }

      // A CLI turn only gets a mid-flight approval channel when approvals are
      // not already bypassed; the MCP server above needs this socket to be
      // reachable by session id.
      const wantsPromptTool =
        ["claude", "claude-code"].includes((payload.agent ?? "claude").toLowerCase()) &&
        !payload.autoApprove;
      const permissionConfig = wantsPromptTool ? writeMcpConfig(ws.data.owner ?? "") : null;

      let command: { args: string[]; label: string };
      try {
        command = buildCommand(payload, cwd, permissionConfig);
      } catch (error) {
        send(ws, {
          type: "error",
          message: error instanceof Error ? error.message : String(error),
        });
        return;
      }

      // Resolve to an absolute path first: a Windows .cmd shim cannot be exec'd
      // by name, and a GUI-launched app has no shell to expand it. The
      // AGENTD_BIN_<AGENT> hook mirrors the scheduler so mocks work in both paths.
      const override =
        process.env[`AGENTD_BIN_${(payload.agent ?? "claude").toUpperCase()}`]?.trim();
      const resolved = override || resolveBinary(command.args[0]);
      if (resolved) command.args[0] = resolved;

      send(ws, { type: "started", agent: command.label, cwd });

      const proc = Bun.spawn(execArgv(command.args), {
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
      let lastError = "";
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

        // Codex CLI surfaces upstream failures as JSON events, not stderr.
        if (event.type === "error" && event.message) {
          lastError = String(event.message);
          return;
        }
        if (event.type === "turn.failed") {
          lastError = String(event.error?.message ?? lastError ?? "执行器返回错误");
          return;
        }

        if (event.type === "result" && event.is_error) {
          lastError = String(event.result ?? "执行器返回错误");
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
          send(ws, { type: "error", message: explainError(lastError || stderr, command.label) });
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
        // The config only carries a one-launch token; it is dead weight now.
        if (permissionConfig) rmSync(permissionConfig, { force: true });
      }
    },
    close(ws) {
      taskListeners.delete(ws);
      if (ws.data.owner && sessionSockets.get(ws.data.owner) === ws) {
        sessionSockets.delete(ws.data.owner);
      }
      refusePending(ws);
      ws.data.child?.kill();
      ws.data.child = undefined;
      ws.data.acp?.kill();
      ws.data.acp = undefined;
      // An open provider request would otherwise keep streaming into a socket
      // nobody is reading.
      ws.data.abort?.abort();
      ws.data.abort = undefined;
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

// A queued task may be waiting for a busy agent, so retry periodically in
// addition to the ticks fired when a task starts or finishes.
void orchestrator.tick();
setInterval(() => void orchestrator.tick(), 3000);
