// Process-launch helpers shared by the CLI adapters and the ACP client.

export const IS_WINDOWS = process.platform === "win32";

/**
 * Bun.spawn cannot exec a .cmd/.bat shim directly, and on Windows most agent
 * CLIs ship as exactly that. Route those through cmd.exe, which also means the
 * arguments need to be plain (no shell metacharacters) — they are.
 */
export function execArgv(argv: string[]): string[] {
  if (!IS_WINDOWS) return argv;
  const [head, ...rest] = argv;
  if (/\.(cmd|bat)$/i.test(head)) return ["cmd.exe", "/d", "/s", "/c", head, ...rest];
  return argv;
}
