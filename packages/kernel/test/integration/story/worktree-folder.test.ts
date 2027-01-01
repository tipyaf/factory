import { readdir, readFile, rename, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { git as kernelGit } from "../../../src/git/git.ts";
import { runAgentOnce } from "../../../src/engine/claude-code-run.ts";
import { keepAndDiscard } from "../../../src/loop/discard.ts";
import { runSandboxed } from "../../../src/loop/sandboxed.ts";
import { takeSnapshot } from "../../../src/loop/scope.ts";
import { git } from "../../support/story-repo.ts";
import { LINK_TARGET, put, textOf, withLinkRepo, type LinkRepo } from "../../support/link-repo.ts";

/** Another repository, with work that no commit holds. */
async function otherRepository(repo: LinkRepo): Promise<string> {
  const other = join(repo.parent, "other");
  await put(other, "work.txt", "committed\n");
  await git(["init", "-q", "-b", "main"], other);
  await git(["add", "-A"], other);
  await git(["-c", "user.name=Ada", "-c", "user.email=ada@example.com", "commit", "-q", "-m", "initial"], other);
  await writeFile(join(other, "work.txt"), "not committed\n");
  await writeFile(join(other, "new.txt"), "untracked\n");
  return other;
}

async function replaced(repo: LinkRepo, target: string): Promise<void> {
  await rename(repo.worktree, join(repo.parent, "moved"));
  await symlink(target, repo.worktree);
}

describe("the worktree folder itself is a real folder (hotfix after checkpoint A2)", () => {
  it("runs no git command in a worktree folder replaced by a link", async () => {
    await withLinkRepo(async (repo) => {
      const other = await otherRepository(repo);
      await replaced(repo, other);
      await expect(keepAndDiscard(repo.context, "2026-01-01T00:00:00.000Z", "start")).rejects.toThrow("WORKTREE_GIT_TAMPERED");
      await expect(kernelGit(["status"], repo.worktree)).rejects.toThrow("WORKTREE_GIT_TAMPERED");
      await expect(takeSnapshot(repo.worktree)).rejects.toThrow("WORKTREE_GIT_TAMPERED");
      expect(await textOf(join(other, "work.txt"))).toBe("not committed\n");
      expect(await textOf(join(other, "new.txt"))).toBe("untracked\n");
    });
  });

  it("runs no git command in a folder of the worktree that leads out of it", async () => {
    await withLinkRepo(async (repo) => {
      const other = await otherRepository(repo);
      await symlink(other, join(repo.worktree, "sub"));
      await expect(kernelGit(["status"], join(repo.worktree, "sub"))).rejects.toThrow("WORKTREE_GIT_TAMPERED");
      // The parent of the worktrees may be reached through a link: the user's own, as `/tmp` on macOS.
      await symlink(repo.parent, join(repo.outside, "alias"));
      const alias = join(repo.outside, "alias", "demo.worktrees", "REQ-010-S-1");
      expect((await kernelGit(["status", "--porcelain"], alias)).stdout).toBe("?? sub\n");
    });
  });

  it("runs no command in a worktree folder replaced by a link", async () => {
    await withLinkRepo(async (repo) => {
      await replaced(repo, repo.outside);
      const run = await runSandboxed("sh -c", ["echo changed > target.txt; echo ran"], repo.worktree, { root: repo.root });
      expect(await readFile(repo.target, "utf8")).toBe("outside\n");
      expect(run.code).toBe(126);
      expect(run.output).toContain("WORKTREE_GIT_TAMPERED");
    });
  });

  it("starts no agent in a worktree folder replaced by a link", async () => {
    await withLinkRepo(async (repo) => {
      await replaced(repo, repo.outside);
      const run = await runAgentOnce({ root: repo.root, agent: "reviewer", playbook: "", prompt: "", workdir: repo.worktree, writablePaths: [], readOnlyPaths: [], target: LINK_TARGET, step: "review", attempt: 1 });
      expect(run).toMatchObject({ ok: false, problems: [{ code: "WORKTREE_GIT_TAMPERED" }] });
      expect(await readdir(repo.outside)).toEqual(["target.txt"]);
    });
  });
});
