#!/usr/bin/env bun
// Stand-in for `claude -p … --output-format stream-json`, used by the
// orchestration probe so scheduling can be tested without a real model.
//
// It answers a planner prompt (contains AGENTD_PLAN_V1) with a JSON plan and
// anything else with a short task result, both as stream-json deltas.

const text = process.argv.slice(2).join(" ");

const plan = [
  { title: "读一遍入口", detail: "阅读 daemon/src/index.ts 的 websocket 分支，列出三种消息类型。" },
  { title: "补一条测试", detail: "为 parsePlan 写一个用例：模型把 JSON 包在说明文字里。" },
  { title: "写变更说明", detail: "在 README 的路线图里补一行编排状态。" },
];

const answer = text.includes("AGENTD_PLAN_V1")
  ? JSON.stringify(plan)
  : `mock 执行完成：${text.replace(/\s+/g, " ").slice(0, 40)}`;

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
