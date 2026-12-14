import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { git } from "../../../src/git/git.ts";
import { changedFiles, commitAll } from "../../../src/loop/worktree.ts";

let parent = "";
let root = "";
let worktree = "";
let marker = "";

/** The test's own git, never the kernel's. */
function testGit(args: readonly string[], cwd: string): string {
  return execFileSync("git", ["-c", "user.name=Ada", "-c", "user.email=ada@example.com", ...args], { cwd, encoding: "utf8" });
}

async function script(path: string, body: string): Promise<void> {
  await mkdir(join(path, ".."), { recursive: true });
  await writeFile(path, `#!/bin/sh\n${body}\n`);
  await chmod(path, 0o755);
}

function lines(text: string): string[] {
  return text.split("\n").filter((line) => line !== "");
}

beforeEach(async () => {
  parent = await realpath(await mkdtemp(join(tmpdir(), "fx-worktree-hooks-")));
  root = join(parent, "repo");
  await mkdir(root);
  await writeFile(join(root, "README.md"), "demo\n");
  testGit(["init", "-q", "-b", "main"], root);
  testGit(["config", "user.name", "Ada"], root);
  testGit(["config", "user.email", "ada@example.com"], root);
  testGit(["add", "-A"], root);
  testGit(["commit", "-q", "-m", "initial"], root);
  worktree = join(parent, "repo.worktrees", "REQ-010-S-1");
  testGit(["worktree", "add", "-q", "-b", "story", worktree], root);
  marker = join(parent, "marker");
});

afterEach(async () => {
  if (parent !== "") await rm(parent, { recursive: true, force: true });
});

describe("REQ-026/S-8 the kernel's git runs no hook, monitor or filter of a worktree", () => {
  it("REQ-026/S-8/AC-4 no hook or monitor of the worktree runs, and the main checkout's post-commit does", async () => {
    testGit(["config", "core.hooksPath", ".githooks"], root);
    testGit(["config", "core.fsmonitor", "./tools/fsm.sh"], root);
    await script(join(root, ".githooks", "post-commit"), `echo main >> '${marker}'`);
    for (const hook of ["post-index-change", "post-commit", "reference-transaction", "post-checkout"]) {
      await script(join(worktree, ".githooks", hook), `echo agent >> '${marker}'`);
    }
    await script(join(worktree, "tools", "fsm.sh"), `echo agent >> '${marker}'`);
    await writeFile(join(worktree, "README.md"), "changed\n");
    await writeFile(marker, "");

    expect(await changedFiles(worktree)).toContain("README.md");
    await commitAll(worktree, "story");
    await git(["checkout", "HEAD", "--", "README.md"], worktree);
    await git(["reset", "--soft", "HEAD"], worktree);
    await git(["worktree", "add", "--detach", join(parent, "repo.worktrees", "REQ"), "story"], root);

    const written = lines(await readFile(marker, "utf8"));
    expect(written).not.toContain("agent");
    expect(written).toEqual(["main"]);
  });

  it("REQ-026/S-8/AC-6 an LFS filter of the user's configuration never runs, and the file keeps its bytes", async () => {
    const filter = join(parent, "filter.sh");
    await script(filter, `echo ran >> '${marker}'\ncat`);
    const globalConfig = join(parent, "gitconfig");
    await writeFile(globalConfig, `[filter "lfs"]\n\tclean = ${filter}\n\tsmudge = ${filter}\n\trequired = true\n`);
    await writeFile(join(worktree, ".gitattributes"), "*.bin filter=lfs -text\n");
    await writeFile(join(worktree, "x.bin"), "data");
    const saved = process.env["GIT_CONFIG_GLOBAL"];
    const savedNoSystem = process.env["GIT_CONFIG_NOSYSTEM"];
    process.env["GIT_CONFIG_GLOBAL"] = globalConfig;
    // Only the test's configuration: a system git-lfs `filter.lfs.process` (as on CI runners) would take over the filter.
    process.env["GIT_CONFIG_NOSYSTEM"] = "1";
    const added = join(parent, "repo.worktrees", "REQ");
    try {
      await commitAll(worktree, "story");
      await git(["worktree", "add", "--detach", added, "story"], root);
      expect(existsSync(marker)).toBe(false);
      // Positive control: a git without the kernel's arguments, on the same configuration, does run the filter.
      await writeFile(join(worktree, "y.bin"), "more");
      testGit(["add", "--", "y.bin"], worktree);
      expect(lines(await readFile(marker, "utf8").catch(() => ""))).toContain("ran");
    } finally {
      if (saved === undefined) delete process.env["GIT_CONFIG_GLOBAL"];
      else process.env["GIT_CONFIG_GLOBAL"] = saved;
      if (savedNoSystem === undefined) delete process.env["GIT_CONFIG_NOSYSTEM"];
      else process.env["GIT_CONFIG_NOSYSTEM"] = savedNoSystem;
    }
    expect(testGit(["cat-file", "blob", "story:x.bin"], root)).toBe("data");
    expect(await readFile(join(added, "x.bin"), "utf8")).toBe("data");
  });
});
