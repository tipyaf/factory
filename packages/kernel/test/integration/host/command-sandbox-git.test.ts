import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { lstat, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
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
  worktree = join(parent, "demo.worktrees", "W");
  git(["worktree", "add", "-q", "-b", "story", worktree], root);
});

afterAll(async () => {
  if (parent !== "") await rm(parent, { recursive: true, force: true });
});

describe("REQ-026/S-6 a sandboxed command cannot rewrite the worktree's .git", () => {
  it("REQ-026/S-6/AC-7 writing, removing, renaming or replacing .git fails, while the rest of the worktree stays writable", async () => {
    const dotGit = join(worktree, ".git");
    const original = await readFile(dotGit, "utf8");
    for (const script of ["printf 'gitdir: /tmp/x\\n' > .git", "rm .git", "mv .git g", "ln -sf /tmp/x .git"]) {
      const result = await runSandboxed("sh -c", [script], worktree, { root });
      expect(result.code, script).not.toBe(0);
      expect((await lstat(dotGit)).isFile(), script).toBe(true);
      expect(await readFile(dotGit, "utf8"), script).toBe(original);
    }
    const ok = await runSandboxed("sh -c", ["echo x > tmp && mv tmp tmp2 && rm tmp2 && echo x > ok"], worktree, { root });
    expect(ok.code, ok.output).toBe(0);
    expect(existsSync(join(worktree, "ok"))).toBe(true);
    expect(existsSync(join(worktree, "tmp"))).toBe(false);
    expect(existsSync(join(worktree, "tmp2"))).toBe(false);
  });
});

// REQ-077/H-2: in the sandbox, Apple's launcher cannot write its cache and starts xcodebuild at each git call.
describe.runIf(process.platform === "darwin")("REQ-077 a sandboxed command finds git before Apple's launcher", () => {
  const FOLDERS = ["/var/db/xcode_select_link/usr/libexec/git-core", "/Library/Developer/CommandLineTools/usr/libexec/git-core"];

  it("with the PATH /usr/bin:/bin, git is the one of a developer folder and leaves no xcrun message", async () => {
    const before = process.env["PATH"];
    process.env["PATH"] = "/usr/bin:/bin";
    try {
      const result = await runSandboxed("sh -c", ["command -v git && git rev-parse HEAD"], worktree, { root });
      expect(result.code, result.output).toBe(0);
      expect(FOLDERS.map((folder) => `${folder}/git`)).toContain(result.output.split("\n")[0]);
      expect(result.output).not.toContain("xcrun_db");
    } finally {
      if (before === undefined) delete process.env["PATH"];
      else process.env["PATH"] = before;
    }
  });
});
