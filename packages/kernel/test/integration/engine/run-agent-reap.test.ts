import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { endProcessGroup, runAgent } from "../../../src/engine/claude-code.ts";
import { fakeClaude, TARGET, withStoryRepo } from "../../support/story-repo.ts";

const INPUT = {
  agent: "spec-writer",
  playbook: "You write specs.",
  prompt: "Write the specs.",
  writablePaths: [".factory/requests/REQ-010/**"],
  readOnlyPaths: [],
  target: TARGET,
  step: "spec_write",
  attempt: 1,
};

const saved = { ...process.env };

afterEach(() => {
  for (const key of ["FX_CLAUDE_BIN", "FX_FAKE_CLAUDE"]) {
    if (saved[key] === undefined) Reflect.deleteProperty(process.env, key);
    else process.env[key] = saved[key];
  }
});

function running(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    expect((error as NodeJS.ErrnoException).code).toBe("ESRCH");
    return false;
  }
}

function stop(pid: number): void {
  try {
    process.kill(pid, "SIGKILL");
  } catch {
    // already gone
  }
}

/** The pid of the fake's background process and the fake's own pid, which is its process group when the engine made one. */
async function pids(file: string): Promise<{ readonly background: number; readonly agent: number }> {
  const [background, agent] = (await readFile(file, "utf8")).split(" ").map(Number);
  return { background: background ?? 0, agent: agent ?? 0 };
}

describe("REQ-028/S-7 the agent's processes are ended before anything is read", () => {
  it("REQ-028/S-7/AC-2 with reapProcesses a process left in the agent's group is gone when the run resolves; without it the run is as today", async () => {
    await withStoryRepo(async ({ root }) => {
      const reaped = join(root, "..", "reaped.pid");
      const fake = await fakeClaude(join(root, "..", "fake"), [{ background: reaped }]);
      Object.assign(process.env, fake.env);
      const result = await runAgent({ ...INPUT, root, workdir: root, reapProcesses: true });
      const first = await pids(reaped);
      try {
        expect(first.background).toBeGreaterThan(0);
        expect(running(first.background)).toBe(false);
        expect(result).toMatchObject({ ok: true, exitCode: 0, status: "success" });
      } finally {
        stop(first.background);
      }
      const kept = join(root, "..", "kept.pid");
      const plain = await fakeClaude(join(root, "..", "fake-plain"), [{ background: kept }]);
      Object.assign(process.env, plain.env);
      const unchanged = await runAgent({ ...INPUT, root, workdir: root });
      const second = await pids(kept);
      try {
        expect(unchanged).toMatchObject({ ok: true, exitCode: 0, status: "success" });
        expect(running(second.background)).toBe(true);
        // No process group of the agent's own: none has the agent's pid as its ID, the leftover is in the kernel's.
        expect(running(-second.agent)).toBe(false);
      } finally {
        stop(second.background);
      }
    });
  });

  it("REQ-028/S-7/AC-2 endProcessGroup answers false when the group never goes, after its wait", async () => {
    const child = spawn("sleep", ["60"], { detached: true, stdio: "ignore" });
    const pid = child.pid ?? 0;
    expect(pid).toBeGreaterThan(0);
    try {
      const started = Date.now();
      const gone: boolean = await endProcessGroup(pid, { alive: () => true, waitMs: 100 });
      const elapsed = Date.now() - started;
      expect(gone).toBe(false);
      expect(elapsed).toBeGreaterThanOrEqual(90);
      expect(elapsed).toBeLessThan(2000);
    } finally {
      stop(pid);
    }
  });
});
