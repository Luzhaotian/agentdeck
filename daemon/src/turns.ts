// One headless turn of a CLI agent, with no socket attached.
//
// The interactive path in index.ts talks to a websocket: it streams chunks,
// forwards permission requests and lets the user cancel. The scheduler needs
// the same parsing but only the final text, so this module owns the parse
// loop and the interactive path stays where it is (for now).

export type TurnResult = { text: string; error: string | null };

export type CliTurnOptions = {
  argv: string[];
  label: string;
  cwd: string;
  /** Called for every streamed text delta; the final text is the concatenation. */
  onText?: (text: string) => void;
  /** Hard stop, e.g. the scheduler cancelled the task. */
  signal?: AbortSignal;
  timeoutMs?: number;
};

type Parsed = { text: string; error: string };

export async function runCliTurn(options: CliTurnOptions): Promise<TurnResult> {
  const { argv, label, cwd, onText, signal } = options;
  if (!argv.length) return { text: "", error: `${label} 的命令是空的` };

  const proc = Bun.spawn(argv, {
    cwd,
    // Claude Code treats stdin as extra prompt text and waits for EOF; a pipe
    // that outlives the process would hang the turn forever.
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
    env: process.env,
  });

  const kill = () => {
    try {
      proc.kill("SIGTERM");
      setTimeout(() => proc.kill("SIGKILL"), 2500);
    } catch {
      // already gone
    }
  };
  if (signal) {
    if (signal.aborted) kill();
    else signal.addEventListener("abort", kill, { once: true });
  }

  let stderr = "";
  void (async () => {
    const decoder = new TextDecoder();
    for await (const chunk of proc.stderr) {
      stderr = (stderr + decoder.decode(chunk)).slice(-2000);
    }
  })();

  const parsed: Parsed = { text: "", error: "" };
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
        parsed.text += String(inner.delta.text);
        onText?.(String(inner.delta.text));
      }
      return;
    }

    if (event.type === "assistant") {
      // Fallback for CLIs that send whole messages instead of deltas.
      if (!parsed.text) {
        for (const block of event.message?.content ?? []) {
          if (block?.type === "text" && block.text) parsed.text += block.text;
        }
      }
      return;
    }

    // Codex CLI: {"type":"item.completed","item":{"type":"agent_message","text":"…"}}
    if (event.type === "item.completed" && event.item?.type === "agent_message") {
      if (event.item.text) parsed.text += String(event.item.text);
      return;
    }
    if (event.msg?.type === "agent_message" && event.msg.message) {
      parsed.text += String(event.msg.message);
      return;
    }

    if (event.type === "error" && event.message) {
      parsed.error = String(event.message);
      return;
    }
    if (event.type === "turn.failed") {
      parsed.error = String(event.error?.message ?? parsed.error ?? "执行器返回错误");
      return;
    }
    if (event.type === "result" && event.is_error) {
      parsed.error = String(event.result ?? "执行器返回错误");
    }
  };

  let buffer = "";
  const decoder = new TextDecoder();
  const timer = options.timeoutMs
    ? setTimeout(() => {
        parsed.error =
          parsed.error || `超过 ${Math.round((options.timeoutMs ?? 0) / 1000)} 秒没有结束`;
        kill();
      }, options.timeoutMs)
    : null;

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
  } catch (error) {
    parsed.error = parsed.error || (error instanceof Error ? error.message : String(error));
  } finally {
    if (timer) clearTimeout(timer);
  }

  if (signal?.aborted) return { text: parsed.text, error: "已取消" };
  if (!parsed.text) {
    return { text: "", error: parsed.error || stderr.trim() || `${label} 没有输出` };
  }
  return { text: parsed.text, error: null };
}
