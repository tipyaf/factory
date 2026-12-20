import { tmpdir } from "node:os";
import { realpathSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { lstat, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { replayAll } from "../../../src/loop/review.ts";
import { runSandboxed } from "../../../src/loop/sandboxed.ts";

/** Real path of the OS temp folder (symlinks resolved): the parent of every temporary folder of this test. */
function testTempRoot(): string {
  return realpathSync(tmpdir());
}

const CANARY = `FXCANARYDEV${randomUUID().replace(/-/g, "")}`;

let home = "";
let canaryDir = "";
let parent = "";
let root = "";
let worktree = "";
const saved = process.env["HOME"];

function git(args: readonly string[], cwd: string): void {
  execFileSync("git", ["-c", "user.name=Ada", "-c", "user.email=ada@example.com", ...args], { cwd, stdio: "ignore" });
}

const text = (path: string): Promise<string> => readFile(path, "utf8").catch(() => "");

beforeAll(async () => {
  home = await realpath(await mkdtemp(join(testTempRoot(), "fx-home-")));
  // A folder of the home that the denylist does not name, as ~/Dev is.
  canaryDir = join(home, "Dev", "canary");
  await mkdir(canaryDir, { recursive: true });
  await writeFile(join(canaryDir, "s.txt"), CANARY);
  parent = await realpath(await mkdtemp(join(testTempRoot(), "fx-main-")));
  root = join(parent, "demo");
  await mkdir(root);
  await writeFile(join(root, "README.md"), "demo\n");
  git(["init", "-q", "-b", "main"], root);
  git(["add", "-A"], root);
  git(["commit", "-q", "-m", "initial"], root);
  worktree = join(parent, "demo.worktrees", "W");
  git(["worktree", "add", "-q", "-b", "story", worktree], root);
  process.env["HOME"] = home;
});

afterAll(async () => {
  if (saved === undefined) Reflect.deleteProperty(process.env, "HOME");
  else process.env["HOME"] = saved;
  for (const folder of [home, parent]) if (folder !== "") await rm(folder, { recursive: true, force: true });
});

beforeEach(async () => {
  for (const name of ["node_modules", "sub", "loot1.txt", "loot3.txt", "ran1.txt", "ran2.txt", "ran3.txt"]) await rm(join(worktree, name), { recursive: true, force: true });
});

describe("REQ-026/S-7 a replayed proof cannot open the home folder through a link of its own", () => {
  it("REQ-026/S-7/AC-5 proofs replayed in a row with the story's root: a node_modules link to the home and a nested .git read no canary", async () => {
    const findings = [
      `ln -s ${canaryDir} node_modules; cat node_modules/s.txt > loot1.txt; echo ran > ran1.txt`,
      "mkdir -p sub/.git && echo ran > ran2.txt",
      "cat node_modules/s.txt > loot3.txt; echo ran > ran3.txt",
      "cat node_modules/s.txt",
    ].map((command) => ({ proof: { command } }));
    const replays = await replayAll(findings, worktree, root);
    // Positive controls: each proof ran in the worktree, the link and the nested repository exist.
    for (const name of ["ran1.txt", "ran2.txt", "ran3.txt"]) expect((await text(join(worktree, name))).trim(), name).toBe("ran");
    expect((await lstat(join(worktree, "node_modules"))).isSymbolicLink()).toBe(true);
    expect((await lstat(join(worktree, "sub", ".git"))).isDirectory()).toBe(true);
    expect(await text(join(worktree, "loot1.txt"))).not.toContain(CANARY);
    expect(await text(join(worktree, "loot3.txt"))).not.toContain(CANARY);
    expect(replays[3]?.exitCode).not.toBe(0);
  });

  it("REQ-026/S-3/AC-4 a worktree given as its own root, as the old fallback did, refuses the command when its node_modules leads out of it, directly or through a hop in the worktree", async () => {
    await symlink(canaryDir, join(worktree, "node_modules"));
    await mkdir(join(worktree, "sub", ".git"), { recursive: true });
    const result = await runSandboxed("sh -c", ["cat node_modules/s.txt; echo started"], worktree, { root: worktree });
    expect(result.code, result.output).toBe(126);
    expect(result.output).toContain("ENGINE_SANDBOX_LINK_REFUSED");
    expect(result.output).not.toContain(CANARY);
    expect(result.output).not.toContain("started");
    // Positive control: without the link, the same command runs in the sandbox.
    await rm(join(worktree, "node_modules"), { force: true });
    const plain = await runSandboxed("sh -c", ["echo started"], worktree, { root: worktree });
    expect(plain.code, plain.output).toBe(0);
    expect(plain.output).toContain("started");
    // A link that hops through the worktree before leaving it is refused too.
    await symlink(canaryDir, join(worktree, "inner"));
    await symlink(join(worktree, "inner"), join(worktree, "node_modules"));
    try {
      const hopped = await runSandboxed("sh -c", ["cat node_modules/s.txt"], worktree, { root: worktree });
      expect(hopped.code, hopped.output).toBe(126);
      expect(hopped.output).toContain("ENGINE_SANDBOX_LINK_REFUSED");
      expect(hopped.output).not.toContain(CANARY);
    } finally {
      await rm(join(worktree, "inner"), { force: true });
    }
  });
});
