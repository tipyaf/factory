import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as sandboxed from "../../../src/loop/sandboxed.ts";

/** Real path of the OS temp folder (symlinks resolved): the parent of every temporary folder of this test. */
function testTempRoot(): string {
  return realpathSync(tmpdir());
}

interface CommandResult {
  readonly code: number;
  readonly output: string;
}

const { runSandboxed } = sandboxed as unknown as {
  readonly runSandboxed: (line: string, extraArgs: readonly string[], worktree: string, options: { readonly root: string; readonly scratch?: string }) => Promise<CommandResult>;
};

const PRE_COMMIT = "#!/bin/sh\nexit 0\n";

let parent = "";
let root = "";
let worktree = "";

function git(args: readonly string[], cwd: string): void {
  execFileSync("git", ["-c", "user.name=Ada", "-c", "user.email=ada@example.com", ...args], { cwd, stdio: "ignore" });
}

beforeAll(async () => {
  parent = await realpath(await mkdtemp(join(testTempRoot(), "fx-main-")));
  root = join(parent, "demo");
  await mkdir(root);
  await writeFile(join(root, "README.md"), "demo\n");
  git(["init", "-q", "-b", "main"], root);
  git(["add", "-A"], root);
  git(["commit", "-q", "-m", "initial"], root);
  git(["config", "core.hooksPath", ".githooks"], root);
  worktree = join(parent, "demo.worktrees", "W");
  git(["worktree", "add", "-q", "-b", "story", worktree], root);
  await mkdir(join(worktree, ".githooks"));
  await writeFile(join(worktree, ".githooks", "pre-commit"), PRE_COMMIT);
});

afterAll(async () => {
  if (parent !== "") await rm(parent, { recursive: true, force: true });
});

describe("REQ-026/S-8 a sandboxed command cannot write .gitmodules or the hooks folder", () => {
  it("REQ-026/S-8/AC-8 writing .gitmodules or the hooks folder fails, while the rest of the worktree stays writable", async () => {
    const hooks = join(worktree, ".githooks");
    for (const script of ["printf '[submodule \"s\"]\\n' > .gitmodules", "echo x > .githooks/post-commit", "echo x >> .githooks/pre-commit", "mv .githooks h2"]) {
      const result = await runSandboxed("sh -c", [script], worktree, { root });
      expect(result.code, script).not.toBe(0);
      expect(existsSync(join(worktree, ".gitmodules")), script).toBe(false);
      expect(await readdir(hooks), script).toEqual(["pre-commit"]);
      expect(await readFile(join(hooks, "pre-commit"), "utf8"), script).toBe(PRE_COMMIT);
    }
    const ok = await runSandboxed("sh -c", ["echo x > ok"], worktree, { root });
    expect(ok.code, ok.output).toBe(0);
    expect(existsSync(join(worktree, "ok"))).toBe(true);
  });
});
