// Provider API keys are credentials, so on macOS they belong in the login
// keychain rather than in the SQLite file that also stores every transcript.
//
// Both directions go through the `security` CLI on purpose: the keychain item
// then belongs to one stable program, and reading it back never raises an
// "agentdeck wants to access your keychain" dialog the user cannot answer from
// this window. Platforms without it keep the key in the settings table, which
// the README calls out.

const SERVICE = "AgentDeck";

function account(providerId: string) {
  return `provider:${providerId}`;
}

function run(args: string[]): { code: number; out: string } | null {
  if (process.platform !== "darwin") return null;
  try {
    const proc = Bun.spawnSync(["security", ...args], {
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    });
    return { code: proc.exitCode ?? 1, out: proc.stdout.toString() };
  } catch {
    return null;
  }
}

export const keychainAvailable = process.platform === "darwin";

export function secretGet(providerId: string): string | null {
  const result = run(["find-generic-password", "-a", account(providerId), "-s", SERVICE, "-w"]);
  if (!result || result.code !== 0) return null;
  const key = result.out.replace(/\n$/, "");
  return key || null;
}

export function secretSet(providerId: string, value: string): boolean {
  if (!value) return false;
  // -U replaces an existing item instead of failing, -T pins the ACL to the
  // one program that will read it back.
  const result = run([
    "add-generic-password",
    "-a",
    account(providerId),
    "-s",
    SERVICE,
    "-w",
    value,
    "-U",
    "-T",
    "/usr/bin/security",
  ]);
  return Boolean(result && result.code === 0);
}

export function secretDelete(providerId: string): void {
  run(["delete-generic-password", "-a", account(providerId), "-s", SERVICE]);
}
