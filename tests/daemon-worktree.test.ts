import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DaemonClient, makeRepo, removeRepo, sh, startDaemon } from "./helpers";

describe("worktrees", () => {
  test("creates one branch and one checkout per run, outside the repo", async () => {
    const repo = makeRepo();
    const data = mkdtempSync(join(tmpdir(), "agentdeck-data-"));
    const daemon = await startDaemon({ cwd: repo, env: { AGENTD_DATA: data } });
    const client = await DaemonClient.open(daemon);
    try {
      client.send({ type: "worktree-create", cwd: repo });
      const first = (await client.next("worktree")).result;
      expect(first.ok).toBe(true);
      expect(first.branch).toMatch(/^agentdeck\/run-/);
      expect(existsSync(first.path)).toBe(true);
      // Kept out of the repo: an in-tree checkout made Vite reload the page.
      expect(realpathSync(first.path).startsWith(realpathSync(data))).toBe(true);
      expect(realpathSync(first.path).startsWith(realpathSync(repo))).toBe(false);

      const listed = sh("git worktree list --porcelain", repo);
      expect(listed).toContain(realpathSync(first.path));
      expect(sh("git branch --list 'agentdeck/*'", repo)).toContain(first.branch);

      client.send({ type: "worktree-create", cwd: repo });
      const second = (await client.next("worktree")).result;
      expect(second.ok).toBe(true);
      expect(second.branch).not.toBe(first.branch);
      expect(second.path).not.toBe(first.path);
    } finally {
      client.close();
      await daemon.stop();
      removeRepo(repo);
      rmSync(data, { recursive: true, force: true });
    }
  }, 25_000);

  test("refuses to create one when the workspace is not a git repo", async () => {
    const plain = mkdtempSync(join(tmpdir(), "agentdeck-plain-"));
    const data = mkdtempSync(join(tmpdir(), "agentdeck-data-"));
    const daemon = await startDaemon({ cwd: plain, env: { AGENTD_DATA: data } });
    const client = await DaemonClient.open(daemon);
    try {
      client.send({ type: "worktree-create", cwd: plain });
      const result = (await client.next("worktree")).result;
      expect(result.ok).toBe(false);
      expect(result.error).toContain("不是 git 仓库");
    } finally {
      client.close();
      await daemon.stop();
      rmSync(plain, { recursive: true, force: true });
      rmSync(data, { recursive: true, force: true });
    }
  }, 25_000);

  test("keeps uncommitted work in place and cleans up a clean one", async () => {
    const repo = makeRepo();
    const data = mkdtempSync(join(tmpdir(), "agentdeck-data-"));
    const daemon = await startDaemon({ cwd: repo, env: { AGENTD_DATA: data } });
    const client = await DaemonClient.open(daemon);
    try {
      client.send({ type: "worktree-create", cwd: repo });
      const tree = (await client.next("worktree")).result;

      writeFileSync(join(tree.path, "draft.txt"), "half done\n");
      client.send({ type: "worktree-remove", cwd: repo, path: tree.path, branch: tree.branch });
      const blocked = (await client.next("worktree-removed")).result;
      expect(blocked.ok).toBe(false);
      expect(blocked.error).toContain("未提交的改动");
      expect(existsSync(tree.path)).toBe(true);
      expect(sh("git branch --list 'agentdeck/*'", repo)).toContain(tree.branch);

      sh(
        "git add draft.txt && git -c user.name=Test -c user.email=test@example.com commit -q -m work",
        tree.path,
      );
      client.send({ type: "worktree-remove", cwd: repo, path: tree.path, branch: tree.branch });
      const removed = (await client.next("worktree-removed")).result;
      expect(removed.ok).toBe(true);
      expect(existsSync(tree.path)).toBe(false);
      expect(sh("git branch --list 'agentdeck/*'", repo)).toBe("");
    } finally {
      client.close();
      await daemon.stop();
      removeRepo(repo);
      rmSync(data, { recursive: true, force: true });
    }
  }, 30_000);

  test("asks for a path instead of guessing", async () => {
    const repo = makeRepo();
    const data = mkdtempSync(join(tmpdir(), "agentdeck-data-"));
    const daemon = await startDaemon({ cwd: repo, env: { AGENTD_DATA: data } });
    const client = await DaemonClient.open(daemon);
    try {
      client.send({ type: "worktree-remove", cwd: repo, path: "  " });
      const result = (await client.next("worktree-removed")).result;
      expect(result.ok).toBe(false);
      expect(result.error).toBe("缺少 path");
    } finally {
      client.close();
      await daemon.stop();
      removeRepo(repo);
      rmSync(data, { recursive: true, force: true });
    }
  }, 25_000);
});
