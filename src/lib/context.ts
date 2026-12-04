import type { Agent, Message, Session } from "../data";
import { agents } from "../data";

/** Total characters of context handed to a CLI per turn. */
const MAX_CONTEXT = 14000;
const MAX_HANDOFF = 2600;

export function messageText(message: Message) {
  return message.blocks
    .map((block) => (block.kind === "text" ? block.text : ""))
    .join("\n")
    .trim();
}

export function transcript(messages: Message[], limit = MAX_CONTEXT) {
  const lines: string[] = [];
  let used = 0;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    const body = messageText(message);
    if (!body) continue;
    const label = message.role === "user" ? "用户" : "助手";
    const line = `${label}：${body}`;
    if (used + line.length > limit) {
      const room = Math.max(0, limit - used - 8);
      if (room > 80) lines.unshift(line.slice(0, room) + "…");
      break;
    }
    lines.unshift(line);
    used += line.length;
  }
  return lines.join("\n\n");
}

export function buildPrompt(
  text: string,
  options: {
    /** The active session's transcript, already including the current turn. */
    messages: Message[];
    /** All transcripts by session id, so a handoff reads the *other* session. */
    allMessages?: Record<string, Message[]>;
    sessions: Session[];
    handoffs: string[];
    cwd?: string;
    /** Skip the history block; the current request is the only new content. */
    skipHistory?: boolean;
    /** Full catalog (CLIs + API providers) so handoff sections name them. */
    catalog?: Agent[];
  },
) {
  const { messages, allMessages, sessions, handoffs, cwd, skipHistory } = options;
  const catalog = options.catalog ?? agents;
  const parts: string[] = [];

  parts.push(
    "你正在 AgentDeck 桌面端里执行任务。下面是同一会话的历史记录" +
      (handoffs.length ? "，以及从其他 Agent 交接过来的摘要" : "") +
      "。请直接基于这些上下文继续，不要复述上下文本身。",
  );

  if (cwd) parts.push(`工作目录：${cwd}`);

  const history = skipHistory ? "" : transcript(messages);
  if (history) parts.push(`## 本会话记录\n${history}`);

  if (handoffs.length) {
    const sections: string[] = [];
    for (const id of handoffs) {
      const session = sessions.find((item) => item.id === id);
      if (!session) continue;
      // The handoff is another session's transcript; falling back to the active
      // one would silently summarise the wrong conversation.
      const source = allMessages?.[id] ?? [];
      const summary = transcript(source, MAX_HANDOFF);
      if (!summary) continue;
      const agent = catalog.find((item) => item.id === session.agent)?.name ?? session.agent;
      sections.push(
        `### ${agent} · ${session.title}（${session.time}）\n${summary}`,
      );
    }
    if (sections.length) {
      parts.push(`## 交接摘要（来自其他 Agent）\n${sections.join("\n\n")}`);
    }
  }

  parts.push(`## 当前请求\n${text}`);
  return parts.join("\n\n");
}

const QUOTA_PATTERN =
  /(quota|额度|余额|balance|insufficient|exceeded|rate.?limit|too many requests|\b429\b|\b402\b|credit)/i;

export function isQuotaError(message: string) {
  return QUOTA_PATTERN.test(message);
}
