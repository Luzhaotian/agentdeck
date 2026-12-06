#!/usr/bin/env bun
// Stand-in for a CLI turn: answers a planner prompt with a plan, but fails every
// task so the orchestration tests can check how failures keep their worktree.
const text = process.argv.slice(2).join(" ");
const plan = [
  { title: "读一遍入口", detail: "先看入口。" },
  { title: "补一条测试", detail: "再补测试。" },
];
if (text.includes("AGENTD_PLAN_V1")) {
  const answer = JSON.stringify(plan);
  const emit = (event: unknown) => process.stdout.write(JSON.stringify(event) + "\n");
  emit({ type: "system", subtype: "init", model: "mock-fail-model", cwd: process.cwd() });
  for (const piece of [answer.slice(0, 60), answer.slice(60)]) {
    if (!piece) continue;
    emit({
      type: "stream_event",
      event: { type: "content_block_delta", delta: { type: "text_delta", text: piece } },
    });
  }
  emit({ type: "result", subtype: "success", is_error: false, result: answer });
  await Bun.sleep(50);
  process.exit(0);
}
process.stderr.write("boom: 模拟执行失败\n");
process.exit(1);
