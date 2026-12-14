import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { chmod, mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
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

/** Records, in the worktree, a nested repository `sub` whose monitor writes the marker, then changes it. */
async function nestedSub(): Promise<void> {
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
}

afterEach(async () => {
  if (parent !== "") await rm(parent, { recursive: true, force: true });
});

describe("REQ-026/S-6 the kernel's git cannot be redirected by a worktree", () => {
  it("REQ-026/S-6/AC-5 a caller's GIT_DIR and GIT_WORK_TREE never redirect the kernel's git in a worktree", async () => {
    const other = join(parent, "other");
    await mkdir(other);
    testGit(["init", "-q", "-b", "main"], other);
    const env = { GIT_DIR: join(other, ".git"), GIT_WORK_TREE: other };
    // Positive control: outside a story worktree, the same variables do reach git.
    const outside = await git(["rev-parse", "--absolute-git-dir"], parent, env);
    expect(outside.code, outside.stderr).toBe(0);
    expect(outside.stdout.trim()).toBe(await realpath(join(other, ".git")));
    const inside = await git(["rev-parse", "--absolute-git-dir", "--show-toplevel"], worktree, env);
    expect(inside.code, inside.stderr).toBe(0);
    expect(inside.stdout.trim().split("\n")).toEqual([await realpath(join(parent, "repo", ".git", "worktrees", "REQ-010-S-1")), worktree]);
  });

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
    await rm(evil, { recursive: true, force: true });
    expect(await changedFiles(worktree)).toContain("README.md");
  });

  it("REQ-026/S-6/AC-6 a nested repository recorded in the worktree runs nothing of the kernel's", async () => {
    await nestedSub();
    await rm(marker, { force: true });

    await expect(changedFiles(worktree)).rejects.toThrow("WORKTREE_NESTED_REPO");
    await expect(git(["diff", "HEAD"], worktree)).rejects.toThrow("WORKTREE_NESTED_REPO");
    expect(existsSync(marker)).toBe(false);
  });
});

describe("REQ-026/S-8 a nested repository or an agent's .gitmodules stops the kernel's git", () => {
  it("REQ-026/S-8/AC-5 a .gitmodules with ignore = none, untracked then committed, stops the kernel's git", async () => {
    await nestedSub();
    await writeFile(join(worktree, "README.md"), "changed\n");
    await writeFile(join(worktree, ".gitmodules"), '[submodule "sub"]\n\tpath = sub\n\turl = ./sub\n\tignore = none\n');
    await rm(marker, { force: true });

    await expect(changedFiles(worktree)).rejects.toThrow("WORKTREE_NESTED_REPO");
    await expect(git(["diff", "HEAD"], worktree)).rejects.toThrow("WORKTREE_NESTED_REPO");
    expect(existsSync(marker)).toBe(false);

    testGit(["add", ".gitmodules"], worktree);
    testGit(["commit", "-q", "-m", "modules"], worktree);
    await rm(marker, { force: true });

    await expect(changedFiles(worktree)).rejects.toThrow("WORKTREE_NESTED_REPO");
    await expect(git(["diff", "HEAD"], worktree)).rejects.toThrow("WORKTREE_NESTED_REPO");
    expect(existsSync(marker)).toBe(false);

    await rm(join(worktree, "sub"), { recursive: true, force: true });
    await rm(join(worktree, ".gitmodules"), { force: true });
    expect(await changedFiles(worktree)).toContain("README.md");
  });

  it("REQ-026/S-8/AC-5 a folder holding a .git file stops the kernel's git, and its removal lets it run", async () => {
    await writeFile(join(worktree, "README.md"), "changed\n");
    await mkdir(join(worktree, "n2"));
    await writeFile(join(worktree, "n2", ".git"), "gitdir: ../xr\n");

    await expect(changedFiles(worktree)).rejects.toThrow("WORKTREE_NESTED_REPO");
    await expect(git(["diff", "HEAD"], worktree)).rejects.toThrow("WORKTREE_NESTED_REPO");

    await rm(join(worktree, "n2"), { recursive: true, force: true });
    expect(await changedFiles(worktree)).toContain("README.md");
  });

  it("REQ-026/S-8/AC-5 a nested git folder named .GIT, or hidden in a folder that cannot be read, stops the kernel's git", async () => {
    await writeFile(join(worktree, "README.md"), "changed\n");
    const sub = join(worktree, "sub");
    await mkdir(sub);
    await writeFile(join(sub, "a.txt"), "a\n");
    testGit(["init", "-q", "-b", "main"], sub);
    testGit(["add", "-A"], sub);
    testGit(["commit", "-q", "-m", "sub"], sub);

    await rename(join(sub, ".git"), join(sub, ".GIT"));
    await expect(changedFiles(worktree)).rejects.toThrow("WORKTREE_NESTED_REPO");
    await rename(join(sub, ".GIT"), join(sub, ".git"));

    await chmod(sub, 0o111);
    try {
      await expect(changedFiles(worktree)).rejects.toThrow("WORKTREE_NESTED_REPO");
    } finally {
      await chmod(sub, 0o755);
    }

    await rm(sub, { recursive: true, force: true });
    expect(await changedFiles(worktree)).toContain("README.md");
  });
});
