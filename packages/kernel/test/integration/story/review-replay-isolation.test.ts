// needs-macos (fails on Linux): it starts the sandbox of the commands
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { replayProof } from "../../../src/loop/review.ts";

const SET = { GH_TOKEN: "ghp_fake_token", ANTHROPIC_API_KEY: "sk-ant-fake-key", ANTHROPIC_AUTH_TOKEN: "fake-token", FX_REPLAY_PROBE: "set" };
const REPO = fileURLToPath(new URL("../../../../../", import.meta.url));

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Waits until the process is gone, for at most `ms`; a killed child may take a moment to be reaped. */
async function gone(pid: number, ms: number): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (!alive(pid)) return true;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return !alive(pid);
}

describe("REQ-017/S-2 proof replays run in a clean environment and their process group is killed", () => {
  let worktree = "";
  const saved: Record<string, string | undefined> = {};

  beforeEach(async () => {
    worktree = await mkdtemp(join(tmpdir(), "fx-replay-"));
    for (const [name, value] of Object.entries(SET)) {
      saved[name] = process.env[name];
      process.env[name] = value;
    }
  });

  afterEach(async () => {
    for (const name of Object.keys(SET)) {
      const value = saved[name];
      if (value === undefined) Reflect.deleteProperty(process.env, name);
      else process.env[name] = value;
    }
    await rm(worktree, { recursive: true, force: true });
  });

  it("REQ-017/S-2/AC-3 keeps the tokens and credentials of fx out of the proof's environment", async () => {
    expect(await replayProof('test -z "$GH_TOKEN"', worktree, worktree)).toEqual({ exitCode: 0, timedOut: false });
    expect(await replayProof('test -z "$ANTHROPIC_API_KEY"', worktree, worktree)).toEqual({ exitCode: 0, timedOut: false });
    expect(await replayProof('test -z "$ANTHROPIC_AUTH_TOKEN"', worktree, worktree)).toEqual({ exitCode: 0, timedOut: false });
    expect(await replayProof('test -z "$FX_REPLAY_PROBE"', worktree, worktree)).toEqual({ exitCode: 0, timedOut: false });
  });

  it("REQ-017/S-2/AC-3 keeps PATH and HOME, so a pnpm proof still runs", async () => {
    const home = process.env["HOME"] ?? "";
    expect(await replayProof(`test "$HOME" = '${home}'`, worktree, worktree)).toEqual({ exitCode: 0, timedOut: false });
    expect(await replayProof("pnpm exec vitest --version", REPO, REPO, 60_000)).toEqual({ exitCode: 0, timedOut: false });
  });

  it("REQ-017/S-2/AC-4 kills the proof's children at the timeout, even one that ignores SIGTERM", async () => {
    const started = Date.now();
    const replay = await replayProof("(trap '' TERM; exec sleep 30) & echo $! > child.pid; wait", worktree, worktree, 500);
    expect(replay).toEqual({ exitCode: 1, timedOut: true });
    expect(Date.now() - started).toBeLessThan(10_000);
    const child = Number((await readFile(join(worktree, "child.pid"), "utf8")).trim());
    expect(child).toBeGreaterThan(0);
    expect(await gone(child, 2_000)).toBe(true);
  });

  it("REQ-017/S-2/AC-5 reports a proof that cannot start as exit code 127", async () => {
    expect(await replayProof("true", join(worktree, "missing"), worktree, 5_000)).toEqual({ exitCode: 127, timedOut: false });
  });

  it("REQ-017/S-2/AC-5 resolves before the timeout when the proof ends", async () => {
    const started = Date.now();
    expect(await replayProof("exit 3", worktree, worktree, 5_000)).toEqual({ exitCode: 3, timedOut: false });
    expect(Date.now() - started).toBeLessThan(5_000);
  });
});
