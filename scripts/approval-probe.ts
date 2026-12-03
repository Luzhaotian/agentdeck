// Drives the approval bus end to end against the mock ACP agent.
const port = Number(process.env.PORT ?? 18096);
const url = `ws://127.0.0.1:${port}/ws?token=t`;

function open(): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    ws.onopen = () => resolve(ws);
    ws.onerror = () => reject(new Error("ws failed"));
  });
}

async function run(label: string, answer: "allow" | "refuse") {
  const ws = await open();
  const log: string[] = [];
  let finished = false;
  const done = new Promise<void>((resolve) => {
    const timer = setTimeout(() => { log.push("TIMEOUT"); resolve(); }, 15000);
    ws.onmessage = (event) => {
      const msg = JSON.parse(String(event.data));
      if (msg.type === "chunk") {
        const text = String(msg.text).replace(/\s+/g, " ").trim();
        if (text) log.push("chunk:" + text);
      } else if (msg.type === "permission") {
        log.push("permission(" + msg.options.map((o: any) => o.name + "/" + o.kind).join(",") + ")");
        const option = msg.options.find((o: any) => o.kind.startsWith("allow"));
        const optionId = answer === "allow" ? option.optionId : null;
        void (async () => {
          const reply = await open();
          reply.send(JSON.stringify({ type: "permission-reply", id: msg.id, optionId }));
          reply.onmessage = () => { log.push("ack"); reply.close(); };
        })();
      } else if (msg.type === "done") {
        log.push("done(" + (msg.stopReason ?? (msg.cancelled ? "cancelled" : "ok")) + ")");
        if (!finished) { finished = true; clearTimeout(timer); resolve(); }
      } else if (msg.type === "error") {
        log.push("error:" + msg.message);
        if (!finished) { finished = true; clearTimeout(timer); resolve(); }
      } else if (msg.type === "meta") {
        log.push("meta:" + msg.model);
      }
    };
  });
  ws.send(JSON.stringify({ type: "prompt", agent: "opencode", text: "跑一遍 ls", autoApprove: false }));
  await done;
  ws.close();
  console.log(label, "=>", JSON.stringify(log));
}

await run("ALLOW", "allow");
await run("REFUSE", "refuse");
