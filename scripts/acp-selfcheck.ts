// Verifies the ACP client against the mock agent: one turn with permission
// granted (自动批准 on) and one with it refused (off). Run: bun scripts/acp-selfcheck.ts <mock-agent path>
import { AcpClient } from "../daemon/src/acp";

const mock = process.argv[2] ?? "scripts/mock-acp-agent.ts";
const isTs = mock.endsWith(".ts");

async function turn(autoApprove: boolean) {
  let text = "";
  const seen: string[] = [];
  const client = AcpClient.start(
    isTs ? "bun" : mock,
    [...(isTs ? [mock] : []), "--acp"],
    process.cwd(),
    {
      onText: (chunk) => {
        text += chunk;
      },
      onTool: (title) => seen.push(title),
      onMeta: (info) => seen.push("meta:" + (info.model ?? "")),
      onPermission: async (request) => {
        seen.push("ask:" + request.title);
        if (!autoApprove) return null;
        const allow =
          request.options.find((option) => option.kind?.startsWith("allow")) ?? request.options[0];
        return allow?.optionId ?? null;
      },
    },
  );
  try {
    await client.handshake(process.cwd());
    const stopReason = await client.prompt("列一下当前目录");
    return { text, seen, stopReason };
  } finally {
    client.kill();
  }
}

const granted = await turn(true);
const refused = await turn(false);
console.log(JSON.stringify({ granted, refused }, null, 2));

const ok =
  granted.text.includes("权限已允许") &&
  granted.seen.some((event) => event.startsWith("ask:")) &&
  refused.text.includes("权限被拒绝");
console.log(ok ? "SELFCHECK OK" : "SELFCHECK FAILED");
if (!ok) process.exit(1);
