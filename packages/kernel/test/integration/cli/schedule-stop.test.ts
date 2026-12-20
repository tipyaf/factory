import { lstat, mkdtemp, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { acquireLease, releaseLease } from "../../../src/loop/schedule-lock.ts";
import { DARWIN, exists, LEASE, leaseText, makeSchedulerFolder, modeOf, snapshot, STOP } from "../../support/schedule-lease.ts";
import { deadPid, leaseByHand, lines, liveLease, output } from "../../support/schedule-guard.ts";
import { fx, withStoryRepo } from "../../support/story-repo.ts";

const NOT_RUNNING = "SCHEDULE_NOT_RUNNING";
const UNSAFE = "SCHEDULE_LOCK_UNSAFE";

function codesOf(stdout: string): string[] {
  return (JSON.parse(stdout) as { problems: { code: string }[] }).problems.map((problem) => problem.code);
}

describe("fx schedule stop", () => {
  it("REQ-033/S-6/AC-6 with no lease it says no scheduler runs and creates no marker", async () => {
    await withStoryRepo(async ({ root }) => {
      const result = await fx(["schedule", "stop"], root);
      expect(result.code, output(result)).toBe(1);
      expect(lines(output(result))).toContain(`${NOT_RUNNING} no scheduler is running here`);
      expect(await exists(join(root, STOP))).toBe(false);

      if (!DARWIN) return;
      const json = await fx(["--json", "schedule", "stop"], root);
      expect(json.code, output(json)).toBe(1);
      const doc = JSON.parse(json.stdout) as Record<string, unknown>;
      expect(Object.keys(doc)).toEqual(["problems"]);
      expect(codesOf(json.stdout)).toEqual([NOT_RUNNING]);
      expect(await exists(join(root, STOP))).toBe(false);
    });
  });

  it("REQ-033/S-6/AC-6 a dead owner's lease is stale on macOS and unsafe elsewhere, and creates no marker", async () => {
    await withStoryRepo(async ({ root }) => {
      await leaseByHand(root, await deadPid());
      const result = await fx(["schedule", "stop"], root);
      expect(result.code, output(result)).toBe(1);
      if (DARWIN) {
        expect(lines(output(result))).toContain(`${NOT_RUNNING} no scheduler is running here (its lease is stale)`);
      } else {
        expect(output(result)).toContain(UNSAFE);
        expect(output(result)).not.toContain(NOT_RUNNING);
      }
      expect(await exists(join(root, STOP))).toBe(false);
    });
  });

  it("REQ-033/S-6/AC-6 a live scheduler gets one stop marker of mode 0600, again on a second call", async () => {
    await withStoryRepo(async ({ root }) => {
      if (!DARWIN) {
        const refused = await acquireLease(root);
        expect(refused.ok ? [] : refused.problems.map((problem) => problem.code)).toEqual(["SCHEDULE_PLATFORM"]);
        return;
      }
      const lease = await liveLease(root);
      try {
        const first = await fx(["schedule", "stop"], root);
        expect(first.code, output(first)).toBe(0);
        expect(lines(output(first))).toContain(`stop requested for the scheduler of pid ${String(process.pid)}`);
        expect((await lstat(join(root, STOP))).isFile()).toBe(true);
        expect(await modeOf(join(root, STOP))).toBe(0o600);

        const second = await fx(["schedule", "stop"], root);
        expect(second.code, output(second)).toBe(0);
        expect((await lstat(join(root, STOP))).isFile()).toBe(true);
        expect((await readdir(join(root, ".fx/scheduler"))).filter((name) => name.startsWith("stop"))).toEqual(["stop"]);

        const json = await fx(["--json", "schedule", "stop"], root);
        expect(json.code, output(json)).toBe(0);
        expect(JSON.parse(json.stdout)).toEqual({ requested: true, pid: process.pid, problems: [] });
      } finally {
        await releaseLease(root, lease);
      }
    });
  });

  it("REQ-033/S-6/AC-6 a lease that is a link is unsafe: no marker and nothing written outside", async () => {
    await withStoryRepo(async ({ root }) => {
      if (!DARWIN) {
        const refused = await acquireLease(root);
        expect(refused.ok ? [] : refused.problems.map((problem) => problem.code)).toEqual(["SCHEDULE_PLATFORM"]);
        return;
      }
      const outside = await mkdtemp(join(tmpdir(), "fx-outside-"));
      try {
        await writeFile(join(outside, "lease.json"), leaseText({ pid: process.pid, host: hostname() }), { mode: 0o600 });
        await makeSchedulerFolder(root);
        await symlink(join(outside, "lease.json"), join(root, LEASE));
        const before = await snapshot(outside);

        const result = await fx(["schedule", "stop"], root);
        expect(result.code, output(result)).toBe(1);
        expect(output(result)).toContain(UNSAFE);
        expect(await exists(join(root, STOP))).toBe(false);
        expect(await snapshot(outside)).toEqual(before);
      } finally {
        await rm(outside, { recursive: true, force: true });
      }
    });
  });
});
