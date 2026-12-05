// Drives the approval bus end to end against the mock ACP agent.
export {};

const port = Number(process.env.PORT ?? 18096);
const token = process.env.TOKEN ?? "t";
const url = `ws://127.0.0.1:${port}/ws?token=${encodeURIComponent(token)}`;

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
    const timer = setTimeout(() => {
      log.push("TIMEOUT");
      resolve();
    }, 15000);
    ws.onmessage = (event) => {
      const msg = JSON.parse(String(event.data));
      if (msg.type === "chunk") {
        const text = String(msg.text).replace(/\s+/g, " ").trim();
        if (text) log.push("chunk:" + text);
      } else if (msg.type === "permission") {
        log.push(
          "permission(" + msg.options.map((o: any) => o.name + "/" + o.kind).join(",") + ")",
        );
        const option = msg.options.find((o: any) => o.kind.startsWith("allow"));
        const optionId = answer === "allow" ? option.optionId : null;
        void (async () => {
          const reply = await open();
          // A reply on a separate socket names the session instead of relying
          // on the (restarting) request id.
          reply.send(
            JSON.stringify({
              type: "permission-reply",
              id: msg.id,
              optionId,
              session: msg.session,
            }),
          );
          reply.onmessage = () => {
            log.push("ack");
            reply.close();
          };
        })();
      } else if (msg.type === "done") {
        log.push("done(" + (msg.stopReason ?? (msg.cancelled ? "cancelled" : "ok")) + ")");
        if (!finished) {
          finished = true;
          clearTimeout(timer);
          resolve();
        }
      } else if (msg.type === "error") {
        log.push("error:" + msg.message);
        if (!finished) {
          finished = true;
          clearTimeout(timer);
          resolve();
        }
      } else if (msg.type === "meta") {
        log.push("meta:" + msg.model);
      }
    };
  });
  ws.send(
    JSON.stringify({
      type: "prompt",
      agent: "opencode",
      session: label.toLowerCase(),
      text: "跑一遍 ls",
      autoApprove: false,
    }),
  );
  await done;
  ws.close();
  console.log(label, "=>", JSON.stringify(log));
}

// Two turns parked at once must not cross wires: each reply names its own
// session, and answering one may not settle the other.
function parked(session: string, text: string) {
  const log: string[] = [];
  let permission: any = null;
  const ws = new WebSocket(url);
  const done = new Promise<void>((resolve) => {
    ws.onmessage = (event) => {
      const msg = JSON.parse(String(event.data));
      if (msg.type === "chunk") log.push(String(msg.text).replace(/\s+/g, " ").trim());
      if (msg.type === "permission") permission = msg;
      if (msg.type === "done") resolve();
    };
  });
  ws.onopen = () => ws.send(JSON.stringify({ type: "prompt", agent: "opencode", session, text }));
  return { ws, log, done, permission: () => permission };
}

async function reply(session: string, id: number, optionId: string | null) {
  const socket = await open();
  const ack = new Promise<boolean>((resolve) => {
    socket.onmessage = (event) => {
      const msg = JSON.parse(String(event.data));
      // "ready" is sent on open too; wait for the actual ack.
      if (msg.type === "permission-ack") resolve(msg.answered === true);
    };
  });
  socket.send(JSON.stringify({ type: "permission-reply", id, optionId, session }));
  const answered = await ack;
  socket.close();
  return answered;
}

async function waitFor(fn: () => boolean, label: string) {
  for (let i = 0; i < 100; i += 1) {
    if (fn()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error("timeout waiting for " + label);
}

async function concurrent() {
  const a = parked("s-a", "跑 A");
  const b = parked("s-b", "跑 B");
  await waitFor(() => Boolean(a.permission()) && Boolean(b.permission()), "both permissions");

  if (a.permission().session !== "s-a" || b.permission().session !== "s-b") {
    console.log(
      "CONCURRENT FAILED: session not echoed",
      a.permission().session,
      b.permission().session,
    );
    process.exit(1);
  }

  // Reply with a bogus id but the right session; routing must still land on
  // B's parked turn and leave A untouched.
  const answeredB = await reply("s-b", -1, "allow");
  const bSettled = await Promise.race([
    b.done.then(() => true),
    new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 5000)),
  ]);
  const aStillParked = a.log.some((line) => line.includes("权限已允许")) === false;

  // A was never answered, so it must still be waiting; its card would be
  // refused by the 180s timeout in real use. Answer it to let the turn finish.
  const aPermission = a.permission();
  const answeredA = aPermission ? await reply("s-a", aPermission.id, "allow") : false;

  const aSettled = await Promise.race([
    a.done.then(() => true),
    new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 5000)),
  ]);
  a.ws.close();
  b.ws.close();

  console.log(
    "CONCURRENT answeredB(by session)=" +
      answeredB +
      " bDone=" +
      bSettled +
      " aUntouchedWhileB=" +
      aStillParked +
      " answeredA=" +
      answeredA +
      " aDone=" +
      aSettled,
  );
  const ok = answeredB && bSettled && aStillParked && answeredA && aSettled;
  console.log(ok ? "CONCURRENT OK" : "CONCURRENT FAILED");
  if (!ok) process.exit(1);
}

await run("ALLOW", "allow");
await run("REFUSE", "refuse");
await concurrent();
