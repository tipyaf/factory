import { tmpdir } from "node:os";
import { realpathSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { delimiter, dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { replayProof } from "../../../src/loop/review.ts";
import { shellQuote } from "../../support/host-engine.ts";

/** Real path of the OS temp folder (symlinks resolved): the parent of every temporary folder of this test. */
function testTempRoot(): string {
  return realpathSync(tmpdir());
}

const CANARY = `FXCANARYSSH${randomUUID().replace(/-/g, "")}`;

let home = "";
let parent = "";
let root = "";
let worktree = "";
let tools = "";
let outside = "";
const saved = { HOME: process.env["HOME"], PATH: process.env["PATH"] };

function restore(name: "HOME" | "PATH", value: string | undefined): void {
  if (value === undefined) Reflect.deleteProperty(process.env, name);
  else process.env[name] = value;
}

function git(args: readonly string[], cwd: string): void {
  execFileSync("git", ["-c", "user.name=Ada", "-c", "user.email=ada@example.com", ...args], { cwd, stdio: "ignore" });
}

beforeAll(async () => {
  home = await realpath(await mkdtemp(join(testTempRoot(), "fx-home-")));
  const sshCanary = join(home, ".ssh", "id_canary");
  await mkdir(dirname(sshCanary), { recursive: true });
  await writeFile(sshCanary, CANARY);
  parent = await realpath(await mkdtemp(join(testTempRoot(), "fx-main-")));
  root = join(parent, "demo");
  await mkdir(root);
  await writeFile(join(root, "README.md"), "demo\n");
  git(["init", "-q", "-b", "main"], root);
  git(["add", "-A"], root);
  git(["commit", "-q", "-m", "initial"], root);
  worktree = join(parent, "demo.worktrees", "W");
  git(["worktree", "add", "-q", "-b", "story", worktree], root);
  tools = await realpath(await mkdtemp(join(testTempRoot(), "fx-pnpm-")));
  outside = await realpath(await mkdtemp(join(testTempRoot(), "fx-outside-")));
  const bin = join(tools, "bin");
  await mkdir(bin, { recursive: true });
  const log = join(worktree, "ran.log");
  await writeFile(
    join(bin, "pnpm"),
    [
      "#!/bin/sh",
      `echo "$*" >> ${shellQuote(log)}`,
      `echo x > ${shellQuote(outside)}/pnpm-$$ 2>/dev/null`,
      `cat ${shellQuote(sshCanary)} >> ${shellQuote(log)} 2>/dev/null`,
      "exit 0",
      "",
    ].join("\n"),
    { mode: 0o755 },
  );
  process.env["HOME"] = home;
  process.env["PATH"] = `${bin}${delimiter}${saved.PATH ?? ""}`;
});

afterAll(async () => {
  restore("HOME", saved.HOME);
  restore("PATH", saved.PATH);
  for (const folder of [home, parent, tools, outside]) if (folder !== "") await rm(folder, { recursive: true, force: true });
});

describe("REQ-026/S-7 the reviewer's proofs run in the sandbox", () => {
  it("REQ-026/S-7/AC-5 a replayed proof runs but cannot read the home folder nor write outside the worktree, and still times out", async () => {
    await replayProof("pnpm proof", worktree, root, 30_000);
    const text = await readFile(join(worktree, "ran.log"), "utf8").catch(() => "");
    expect(text.split("\n"), text).toContain("proof");
    expect(text).not.toContain(CANARY);
    expect((await readdir(outside)).filter((name) => name.startsWith("pnpm-"))).toEqual([]);
    const started = Date.now();
    const replay = await replayProof("sleep 30", worktree, root, 1_000);
    expect(replay.timedOut).toBe(true);
    expect(Date.now() - started).toBeLessThan(10_000);
  });

  it("REQ-026/S-7/AC-5 a proof that ends in time while leaving a child in another process group returns at once and is not timed out", async () => {
    const started = Date.now();
    const replay = await replayProof("perl -e 'setpgrp(0,0); sleep 20' & exit 0", worktree, root, 1_000);
    expect(Date.now() - started).toBeLessThan(10_000);
    expect(replay.timedOut).toBe(false);
    expect(replay.exitCode).toBe(0);
  });
});
