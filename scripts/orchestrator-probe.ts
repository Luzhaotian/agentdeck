// Drives the task scheduler through the daemon websocket against mock CLIs.
//
//   AGENTD_BIN_CLAUDE=scripts/mock-claude AGENTD_BIN_CODEX=… AGENTD_BIN_CURSOR=…
//
// Prints one line per task once every task is terminal, then exits 1 if any
// task failed so it can be used as a check.
import { existsSync } from "node:fs";

export {};

const port = Number(process.env.PORT ?? 18100);
const token = process.env.TOKEN ?? "t";
const url = `ws://127.0.0.1:${port}/ws?token=${encodeURIComponent(token)}`;

const goal = process.env.GOAL ?? "把 agentdeck 的编排层跑通：读代码、补测试、写文档。";
const terminal = new Set(["done", "failed", "cancelled"]);

const ws = new WebSocket(url);
await new Promise<void>((resolve, reject) => {
  ws.onopen = () => resolve();
  ws.onerror = () => reject(new Error("ws failed"));
});

let tasks: any[] = [];
const events: string[] = [];
let settle: (value: boolean) => void = () => {};
const finished = new Promise<boolean>((resolve) => {
  settle = resolve;
});

const timer = setTimeout(() => {
  events.push("TIMEOUT");
  settle(false);
}, 120_000);

const check = () => {
  if (!tasks.length) return;
  if (tasks.every((task) => terminal.has(task.status))) {
    clearTimeout(timer);
    settle(true);
  }
};

ws.onmessage = (event) => {
  const msg = JSON.parse(String(event.data));
  if (msg.type === "tasks") {
    tasks = msg.tasks ?? [];
    events.push(`tasks(${tasks.map((task: any) => task.status).join(",") || "empty"})`);
    check();
    return;
  }
  if (msg.type === "orchestrate-result") {
    events.push(msg.ok ? "orchestrate:ok" : `orchestrate:error(${msg.error})`);
    tasks = msg.tasks ?? [];
    check();
    if (!msg.ok) {
      clearTimeout(timer);
      settle(false);
    }
    return;
  }
};

ws.send(JSON.stringify({ type: "tasks" }));
ws.send(JSON.stringify({ type: "orchestrate", goal, autoApprove: true }));

const ok = await finished;
ws.close();

console.log("events: " + events.slice(-8).join(" | "));
let failures = 0;
for (const task of tasks) {
  const tree = task.worktree?.path ?? "-";
  const treeExists = tree !== "-" && existsSync(tree);
  const result = String(task.result ?? task.error ?? "")
    .replace(/\s+/g, " ")
    .slice(0, 60);
  console.log(
    [
      task.id,
      task.status,
      task.agent,
      task.title,
      treeExists ? "worktree:ok" : "worktree:missing",
      result,
    ].join(" | "),
  );
  if (task.status !== "done") failures += 1;
}

if (!ok || failures || !tasks.length) {
  console.error(`FAIL ok=${ok} tasks=${tasks.length} failures=${failures}`);
  process.exit(1);
}
console.log(
  `OK ${tasks.length} tasks dispatched to ${new Set(tasks.map((t) => t.agent)).size} agent(s)`,
);
