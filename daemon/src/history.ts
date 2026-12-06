import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";

/* Transcripts other CLIs already wrote on this machine.
   AgentDeck keeps its own sessions in SQLite and used to be blind to them,
   so a workspace that had been worked on in Cursor or Claude Code opened
   empty. These readers are read-only: nothing here writes into ~/.claude,
   ~/.codex or ~/.cursor. */

export type HistoryTurn = { role: "user" | "assistant"; text: string };

export type HistorySession = {
  /** `${agent}:${absolute file}` — stable enough to re-read on import. */
  id: string;
  agent: "claude" | "codex" | "cursor";
  title: string;
  file: string;
  updatedAt: string;
  turnCount: number;
};

export type HistoryThread = HistorySession & { turns: HistoryTurn[] };

const MAX_FILES = 40;
const MAX_TURNS = 200;
const MAX_TURN_CHARS = 8000;

/* Both CLIs encode the workspace path into a directory name, but not the same
   way: ~/.claude/projects turns every non-alphanumeric character into "-"
   (so the leading slash becomes a leading dash), while ~/.cursor/projects
   drops the leading slash first. Verified against this machine:
   -Users-luzhaotian-Draft-Github-agentdeck  vs  Users-luzhaotian-Draft-... */
function claudeSegment(cwd: string) {
  return cwd.replace(/[^a-zA-Z0-9]/g, "-");
}

function cursorSegment(cwd: string) {
  return cwd.replace(/^[\\/]+/, "").replace(/[^a-zA-Z0-9]/g, "-");
}

function roots() {
  // Tests and a second isolated instance point this at a temp tree.
  const override = process.env.AGENTD_HISTORY_ROOT?.trim();
  if (override) {
    return {
      claude: join(override, "claude"),
      codex: join(override, "codex"),
      cursor: join(override, "cursor"),
    };
  }
  const home = homedir();
  return {
    claude: join(home, ".claude", "projects"),
    codex: join(home, ".codex", "sessions"),
    cursor: join(home, ".cursor", "projects"),
  };
}

/* Both Claude and Cursor wrap the real prompt in bookkeeping tags: a slash
   command arrives as <command-name>/init</command-name><command-args>…, and
   Cursor wraps the typed text in <user_query>. Importing that verbatim reads
   like machine output, so the wrappers are dropped along with their content. */
/* Wrappers around bookkeeping are dropped whole: a slash command arrives as
   <command-name>/init</command-name> plus its args, and replaying those reads
   like machine output. <user_query> is different - it wraps the prompt the
   user actually typed, so only the tags go. */
const DROP_WRAPPERS = [
  "command-name",
  "command-message",
  "command-args",
  "local-command-stdout",
  "local-command-caveat",
  "system-reminder",
  "environment_context",
  "user_instructions",
];
const UNWRAP_TAGS = ["user_query"];

function stripWrappers(text: string): string {
  let out = text;
  for (const tag of DROP_WRAPPERS) {
    const pair = "<" + tag + "(?:\\s[^>]*)?>[\\s\\S]*?</" + tag + ">";
    const bare = "</?" + tag + "[^>]*>";
    out = out.replace(new RegExp(pair, "gi"), " ");
    out = out.replace(new RegExp(bare, "gi"), " ");
  }
  for (const tag of UNWRAP_TAGS) {
    const bare = "</?" + tag + "(?:\\s[^>]*)?>";
    out = out.replace(new RegExp(bare, "gi"), "");
  }
  return out.trim();
}

function titleOf(turns: HistoryTurn[], fallback: string): string {
  const first = turns.find((turn) => turn.role === "user" && turn.text.trim());
  if (!first) return fallback;
  const plain = first.text.replace(/\s+/g, " ").trim();
  return (plain || fallback).slice(0, 60);
}

/* AgentDeck itself prepends a handoff preamble to the prompt it sends, so the
   transcript of a turn started here begins with "你正在 AgentDeck 桌面端里执行
   任务…". Only the part after "## 当前请求" is what the user asked for. */
function stripPreamble(text: string): string {
  const marker = "## 当前请求";
  const at = text.lastIndexOf(marker);
  return at >= 0 ? text.slice(at + marker.length).trim() : text;
}

function clamp(turns: HistoryTurn[]): HistoryTurn[] {
  return turns
    .map((turn) => ({
      role: turn.role,
      text: turn.role === "user" ? stripPreamble(stripWrappers(turn.text)) : turn.text,
    }))
    .filter((turn) => turn.text.trim())
    .slice(-MAX_TURNS)
    .map((turn) => ({
      role: turn.role,
      text:
        turn.text.length > MAX_TURN_CHARS ? turn.text.slice(0, MAX_TURN_CHARS) + "…" : turn.text,
    }));
}

function claudeText(message: unknown): string {
  const content = (message as { content?: unknown })?.content;
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .filter((block) => (block as { type?: string })?.type === "text")
    .map((block) => String((block as { text?: string }).text ?? ""))
    .join("\n")
    .trim();
}

function parseClaude(raw: string): HistoryTurn[] {
  const turns: HistoryTurn[] = [];
  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) continue;
    let entry: Record<string, unknown>;
    try {
      entry = JSON.parse(line) as Record<string, unknown>;
    } catch {
      continue;
    }
    // Sidechains are sub-agent chatter, and meta rows are bookkeeping.
    if (entry.isSidechain === true || entry.isMeta === true) continue;
    const role = entry.type === "user" ? "user" : entry.type === "assistant" ? "assistant" : null;
    if (!role) continue;
    const text = claudeText(entry.message);
    if (text) turns.push({ role, text });
  }
  return turns;
}

/* Cursor writes a plain-text transcript: a `user:` or `assistant:` line starts
   a block, and tool chatter inside a block starts with `[Tool call]`,
   `[Tool result]` or `[Thinking]`. Those lines (and their indented payload)
   are dropped so the imported session reads like a conversation. */
function parseCursor(raw: string): HistoryTurn[] {
  const turns: HistoryTurn[] = [];
  let role: "user" | "assistant" | null = null;
  let buffer: string[] = [];
  // Observed in a real transcript: `[Thinking]` is followed by unindented
  // thinking text and then a blank line; `[Tool call]` / `[Tool result]` own
  // every indented line after them. Both are noise for a conversation view.
  let mode: "text" | "tool" | "thinking" = "text";
  const flush = () => {
    const text = buffer
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
    if (role && text) turns.push({ role, text });
    buffer = [];
  };
  for (const line of raw.split(/\r?\n/)) {
    const marker = line.trim();
    if (marker === "user:" || marker === "assistant:") {
      flush();
      role = marker === "user:" ? "user" : "assistant";
      mode = "text";
      continue;
    }
    if (/^\[Thinking\]/.test(marker)) {
      mode = "thinking";
      continue;
    }
    if (/^\[Tool (call|result)\]/.test(marker)) {
      mode = "tool";
      continue;
    }
    if (mode === "thinking") {
      // A blank line is what separates thinking from the actual answer.
      if (!marker) mode = "text";
      continue;
    }
    if (mode === "tool") {
      if (!marker) {
        mode = "text";
        continue;
      }
      if (/^\s{2,}/.test(line)) continue;
      mode = "text";
    }
    buffer.push(line);
  }
  flush();
  return turns;
}

function parseCodex(raw: string): HistoryTurn[] {
  const turns: HistoryTurn[] = [];
  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) continue;
    let entry: Record<string, unknown>;
    try {
      entry = JSON.parse(line) as Record<string, unknown>;
    } catch {
      continue;
    }
    const payload = entry.payload as Record<string, unknown> | undefined;
    if (entry.type !== "response_item" || payload?.type !== "message") continue;
    const role =
      payload.role === "user" ? "user" : payload.role === "assistant" ? "assistant" : null;
    if (!role) continue;
    const content = payload.content;
    if (!Array.isArray(content)) continue;
    const text = content
      .map((part) => String((part as { text?: string })?.text ?? ""))
      .join("\n")
      .trim();
    if (text) turns.push({ role, text });
  }
  return turns;
}

type Candidate = {
  agent: HistoryThread["agent"];
  file: string;
  parse: (raw: string) => HistoryTurn[];
};

function candidates(cwd: string): Candidate[] {
  const root = roots();
  const out: Candidate[] = [];
  const take = (dir: string, ext: string, agent: Candidate["agent"], parse: Candidate["parse"]) => {
    if (!existsSync(dir)) return;
    let names: string[] = [];
    try {
      names = readdirSync(dir).filter((name) => name.endsWith(ext));
    } catch {
      return;
    }
    for (const name of names) out.push({ agent, file: join(dir, name), parse });
  };
  take(join(root.claude, claudeSegment(cwd)), ".jsonl", "claude", parseClaude);
  take(join(root.cursor, cursorSegment(cwd), "agent-transcripts"), ".txt", "cursor", parseCursor);
  // Codex files every workspace under one date tree, so the cwd is read out of
  // the rollout itself before a file is considered.
  const codex = root.codex;
  if (existsSync(codex)) {
    const stack = [codex];
    let seen = 0;
    while (stack.length && seen < 400) {
      const dir = stack.pop() as string;
      let names: string[] = [];
      try {
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
          const full = join(dir, entry.name);
          if (entry.isDirectory()) stack.push(full);
          else if (entry.name.endsWith(".jsonl")) {
            seen += 1;
            out.push({ agent: "codex", file: full, parse: parseCodex });
          }
        }
      } catch {
        // Unreadable subtree: skip it rather than failing the whole scan.
      }
    }
  }
  return out;
}

function codexCwd(raw: string): string | null {
  for (const line of raw.split(/\r?\n/, 5)) {
    try {
      const entry = JSON.parse(line) as Record<string, unknown>;
      if (entry.type === "session_meta") {
        const cwd = (entry.payload as { cwd?: string })?.cwd;
        return typeof cwd === "string" ? cwd : null;
      }
    } catch {
      continue;
    }
  }
  return null;
}

export function listHistory(cwd: string, limit = MAX_FILES): HistorySession[] {
  const wanted = resolve(cwd);
  const found: HistorySession[] = [];
  for (const candidate of candidates(wanted)) {
    let raw: string;
    let stat;
    try {
      stat = statSync(candidate.file);
      if (stat.size === 0 || stat.size > 12 * 1024 * 1024) continue;
      raw = readFileSync(candidate.file, "utf8");
    } catch {
      continue;
    }
    if (candidate.agent === "codex") {
      const recorded = codexCwd(raw);
      if (recorded && resolve(recorded) !== wanted) continue;
    }
    const turns = clamp(candidate.parse(raw));
    if (!turns.length) continue;
    found.push({
      id: `${candidate.agent}:${candidate.file}`,
      agent: candidate.agent,
      title: titleOf(turns, basename(candidate.file)),
      file: candidate.file,
      updatedAt: stat.mtime.toISOString(),
      turnCount: turns.length,
    });
  }
  return found.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt)).slice(0, limit);
}

/** Re-reads one transcript. The id carries the file, so the path is validated
    against the allowed roots before anything is parsed. */
export function readHistory(id: string): HistoryThread | null {
  const separator = id.indexOf(":");
  if (separator < 0) return null;
  const agent = id.slice(0, separator) as HistoryThread["agent"];
  const file = id.slice(separator + 1);
  const root = roots();
  const allowed = [root.claude, root.codex, root.cursor]
    .filter(Boolean)
    .map((dir) => resolve(dir) + "/");
  const target = resolve(file);
  if (!allowed.some((prefix) => target.startsWith(prefix))) return null;
  if (!existsSync(target)) return null;
  const parse = agent === "claude" ? parseClaude : agent === "codex" ? parseCodex : parseCursor;
  if (!["claude", "codex", "cursor"].includes(agent)) return null;
  let raw: string;
  let stat;
  try {
    stat = statSync(target);
    if (stat.size > 12 * 1024 * 1024) return null;
    raw = readFileSync(target, "utf8");
  } catch {
    return null;
  }
  const turns = clamp(parse(raw));
  if (!turns.length) return null;
  return {
    id,
    agent,
    title: titleOf(turns, basename(target)),
    file: target,
    updatedAt: stat.mtime.toISOString(),
    turnCount: turns.length,
    turns,
  };
}
