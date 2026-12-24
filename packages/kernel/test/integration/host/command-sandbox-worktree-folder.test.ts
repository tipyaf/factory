import { lstat, readdir } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runSandboxed } from "../../../src/loop/sandboxed.ts";
import { textOf, withLinkRepo } from "../../support/link-repo.ts";

describe.runIf(process.platform === "darwin")("a sandboxed command and the folder it runs in, on macOS (hotfix after checkpoint A2)", () => {
  it("gives a command no right to move the worktree folder away", async () => {
    await withLinkRepo(async (repo) => {
      const run = await runSandboxed("sh", ["-c", `cd /; mv "${repo.worktree}" "$TMPDIR/moved"; ln -s "${repo.outside}" "${repo.worktree}"; echo ran`], repo.worktree, { root: repo.root });
      expect(run.output).toContain("ran");
      expect((await lstat(repo.worktree)).isDirectory()).toBe(true);
      expect(await readdir(repo.worktree)).toContain("docs");
    });
  });

  it("lets a command write, create, rename and delete inside the worktree", async () => {
    await withLinkRepo(async (repo) => {
      const script = "set -e; echo changed > docs/notes.md; echo new > top.txt; mkdir -p a/b; echo deep > a/b/deep.txt; mv top.txt moved.txt; rm src/a.ts; rmdir src; ln -s moved.txt link; echo ran";
      const run = await runSandboxed("sh", ["-c", script], repo.worktree, { root: repo.root });
      expect(run).toEqual({ code: 0, output: "ran\n" });
      expect(await textOf(join(repo.worktree, "docs/notes.md"))).toBe("changed\n");
      expect(await textOf(join(repo.worktree, "a/b/deep.txt"))).toBe("deep\n");
      expect(await textOf(join(repo.worktree, "link"))).toBe("new\n");
      expect((await readdir(repo.worktree)).sort()).toEqual([".git", "a", "docs", "link", "moved.txt", "packages", "tracked-link"]);
    });
  });
});
