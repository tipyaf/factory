import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { git } from "../../../src/git/git.ts";
import { changedFiles } from "../../../src/loop/worktree.ts";

let parent = "";
let worktree = "";
let marker = "";
let script = "";

/** The test's own git, never the kernel's. */
function testGit(args: readonly string[], cwd: string): void {
  execFileSync("git", ["-c", "user.name=Ada", "-c", "user.email=ada@example.com", ...args], { cwd, stdio: "ignore" });
}

beforeEach(async () => {
  parent = await realpath(await mkdtemp(join(tmpdir(), "fx-worktree-git-")));
  const root = join(parent, "repo");
  await mkdir(root);
  await writeFile(join(root, "README.md"), "demo\n");
  testGit(["init", "-q", "-b", "main"], root);
  testGit(["add", "-A"], root);
  testGit(["commit", "-q", "-m", "initial"], root);
  worktree = join(parent, "repo.worktrees", "REQ-010-S-1");
  testGit(["worktree", "add", "-q", "-b", "story", worktree], root);
  marker = join(parent, "marker");
  script = join(parent, "fsmonitor.sh");
  await writeFile(script, `#!/bin/sh\necho ran > '${marker}'\n`);
  await chmod(script, 0o755);
});

afterEach(async () => {
  if (parent !== "") await rm(parent, { recursive: true, force: true });
});

describe("REQ-026/S-6 the kernel's git cannot be redirected by a worktree", () => {
  it("REQ-026/S-6/AC-5 a redirected .git stops the kernel's git before it runs, and the restored one lists the changes", async () => {
    await writeFile(join(worktree, "README.md"), "changed\n");
    const evil = join(worktree, "x");
    testGit(["init", "-q", "--bare", evil], parent);
    testGit(["--git-dir", evil, "config", "core.bare", "false"], parent);
    testGit(["--git-dir", evil, "config", "core.fsmonitor", script], parent);
    const dotGit = join(worktree, ".git");
    const original = await readFile(dotGit, "utf8");
    await writeFile(dotGit, `gitdir: ${evil}\n`);

    await expect(changedFiles(worktree)).rejects.toThrow("WORKTREE_GIT_TAMPERED");
    expect(existsSync(marker)).toBe(false);

    await writeFile(dotGit, original);
    expect(await changedFiles(worktree)).toContain("README.md");
  });

  it("REQ-026/S-6/AC-6 a nested repository recorded in the worktree runs nothing of the kernel's", async () => {
    const sub = join(worktree, "sub");
    await mkdir(sub);
    await writeFile(join(sub, "a.txt"), "a\n");
    testGit(["init", "-q", "-b", "main"], sub);
    testGit(["add", "-A"], sub);
    testGit(["commit", "-q", "-m", "sub"], sub);
    testGit(["config", "core.fsmonitor", script], sub);
    testGit(["add", "-A"], worktree);
    testGit(["commit", "-q", "-m", "nested"], worktree);
    await writeFile(join(sub, "a.txt"), "changed\n");
    await rm(marker, { force: true });

    await changedFiles(worktree);
    await git(["diff", "HEAD"], worktree);
    expect(existsSync(marker)).toBe(false);
  });
});
