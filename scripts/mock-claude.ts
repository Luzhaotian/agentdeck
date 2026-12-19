#!/usr/bin/env bun
// Stand-in for `claude -p … --output-format stream-json`, used by
// tests/daemon-prompt.test.ts to exercise streaming, the cwd override and
// cancel without calling a real model.

const text = process.argv.slice(2).join(" ");

const answer = `mock 执行完成：${text.replace(/\s+/g, " ").slice(0, 40)}`;

const emit = (event: unknown) => process.stdout.write(JSON.stringify(event) + "\n");

// Lets a probe cancel a task that is genuinely still running.
const sleepMs = Number(process.env.MOCK_SLEEP_MS ?? 0);
if (sleepMs > 0) await Bun.sleep(sleepMs);

emit({ type: "system", subtype: "init", model: "mock-plan-model", cwd: process.cwd() });
for (const piece of [answer.slice(0, 60), answer.slice(60)]) {
  if (!piece) continue;
  emit({
    type: "stream_event",
    event: { type: "content_block_delta", delta: { type: "text_delta", text: piece } },
  });
}
emit({ type: "result", subtype: "success", is_error: false, result: answer });
await Bun.sleep(60);
