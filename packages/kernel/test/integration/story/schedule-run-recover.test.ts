import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { realChildAlive } from "../../../src/loop/schedule-ports.ts";
import { runSchedule } from "../../../src/loop/schedule-run.ts";
import { childrenText, scheduleExit, type ScheduleResult } from "../../../src/story/schedule-stop.ts";
import { type Clock, exists, LEASE, leaseText, makeSchedulerFolder, writeDated } from "../../support/schedule-lease.ts";
import {
  blockedOf,
  CHILDREN,
  childrenNow,
  fakePorts,
  type FakeOptions,
  iso,
  requestOf,
  scheduleRecords,
  startClock,
  STEPS,
  toPr,
  withRunRepo,
} from "../../support/schedule-run.ts";
import { appendLine, type StoryRepo } from "../../support/story-repo.ts";

const DEAD_TOKEN = "fedcba9876543210fedcba9876543210";
const DEAD_PID = 999_999;
const CHILD_PID = 4242;
const BUILD_010 = ["request", "run", "REQ-010"];

/**
 * REQ-010 and REQ-011 ready for `build`; the lease of a scheduler that died (its pid dead for the hooks), its `children.json`
 * holding REQ-010's child (or none) and a `scheduled` record of REQ-010 with no `schedule_ended`.
 */
async function withDeadScheduler(withChild: boolean, fn: (repo: StoryRepo, clock: Clock) => Promise<void>): Promise<void> {
  await withRunRepo(
    async (repo) => {
      const clock = startClock();
      const old = clock.now - 600_000;
      await makeSchedulerFolder(repo.root);
      await writeDated(repo.root, LEASE, leaseText({ token: DEAD_TOKEN, pid: DEAD_PID, host: "h1", startedAt: iso(old) }), old);
      const children = withChild ? [{ request: "REQ-010", stage: "build" as const, argv: BUILD_010, pid: CHILD_PID, startedAt: iso(old) }] : [];
      await writeDated(repo.root, CHILDREN, childrenText(DEAD_TOKEN, children), old);
      await appendLine(repo.root, STEPS, { at: iso(old), level: "L0", target: "REQ-010", step: "scheduled", stage: "build", command: BUILD_010 });
      await fn(repo, clock);
    },
    { others: ["REQ-011"], ceiling: 2 },
  );
}

function ports(root: string, clock: Clock, childAlive: (pid: number) => boolean): ReturnType<typeof fakePorts> {
  const options: FakeOptions = {
    clock,
    childAlive,
    hooks: { isAlive: (pid) => pid !== DEAD_PID },
    onSpawn: (child) => {
      child.end({ exit: 0 }, () => toPr(root, requestOf(child.call.argv)));
    },
  };
  return fakePorts(root, options);
}

/** REQ-010's end, recorded by the restart: `exit` null, `failed`, the request blocked; REQ-011 started and REQ-010 not. */
async function expectRecovered(root: string, h: ReturnType<typeof fakePorts>): Promise<void> {
  const ends = (await scheduleRecords(root)).filter((record) => record["step"] === "schedule_ended" && record["target"] === "REQ-010");
  expect(ends.map((record) => [record["stage"], record["command"], record["exit"], record["reason"]])).toEqual([["build", BUILD_010, null, "failed"]]);
  expect(await blockedOf(root, "REQ-010", h.clock)).toBe("build failed");
  expect(h.spawns.map((call) => requestOf(call.argv))).toEqual(["REQ-011"]);
  expect(h.kills).toEqual([]);
}

describe("runSchedule: the children of a scheduler that died", () => {
  it("REQ-033/S-9/AC-6 a recorded child still alive refuses the run and releases the lease", async () => {
    await withDeadScheduler(true, async ({ root }, clock) => {
      const h = ports(root, clock, (pid) => pid === CHILD_PID);
      const result: ScheduleResult = await runSchedule(root, h.options(), h.ports, h.print);

      expect(h.spawns).toEqual([]);
      expect(result.problems.map((item) => item.code)).toEqual(["SCHEDULE_CHILD_RUNNING"]);
      expect(result.problems[0]?.message).toContain("REQ-010 build");
      expect(result.problems[0]?.message).toContain(String(CHILD_PID));
      expect(result.outcome).toBe("refused");
      expect(scheduleExit(result)).toBe(1);
      expect(await exists(join(root, LEASE))).toBe(false);
      expect(h.kills).toEqual([]);
    });
  });

  it("REQ-033/S-9/AC-6 with --wait the run waits for the recorded child, then records its end and goes on", async () => {
    await withDeadScheduler(true, async ({ root }, clock) => {
      let answers = 0;
      const h = ports(root, clock, (pid) => {
        if (pid !== CHILD_PID) return false;
        answers += 1;
        return answers <= 2;
      });
      const result: ScheduleResult = await runSchedule(root, h.options({ wait: true }), h.ports, h.print);

      const first = h.spawns[0]?.at ?? 0;
      const before = h.sleeps.filter((item) => item.at < first);
      expect(before.length).toBeGreaterThanOrEqual(2);
      for (const item of h.sleeps) expect(item.ms).toBeLessThanOrEqual(1000);
      await expectRecovered(root, h);
      expect(result.problems).toEqual([]);
    });
  });

  it("REQ-033/S-9/AC-6 a recorded child that is gone gets its end, leaves children.json, and the run goes on", async () => {
    await withDeadScheduler(true, async ({ root }, clock) => {
      const h = ports(root, clock, () => false);
      const result: ScheduleResult = await runSchedule(root, h.options(), h.ports, h.print);

      await expectRecovered(root, h);
      const atSpawn = (h.spawns[0]?.childrenAtSpawn?.children ?? []).map((entry) => entry["pid"]);
      expect(atSpawn).not.toContain(CHILD_PID);
      expect((childrenNow(root)?.children ?? []).map((entry) => entry["pid"])).not.toContain(CHILD_PID);
      expect(result.ended.map((unit) => [unit.request, unit.reason])).toEqual([["REQ-011", "done"]]);
    });
  });

  it("REQ-033/S-9/AC-6 a scheduled record with no child in the file gets its end and nothing is signalled", async () => {
    await withDeadScheduler(false, async ({ root }, clock) => {
      const h = ports(root, clock, () => false);
      await runSchedule(root, h.options(), h.ports, h.print);

      await expectRecovered(root, h);
    });
  });

  it("REQ-033/S-9/AC-6 realChildAlive reads ps through its runner and fails closed", () => {
    const script = "/work/factory/packages/kernel/src/cli/main.ts";
    const pid = process.pid;
    const alive = (text: string): boolean => realChildAlive(script, () => ({ ok: true, text }))(pid);

    expect(realChildAlive(script, () => ({ ok: false }))(pid)).toBe(true);
    expect(alive("")).toBe(false);
    expect(alive(`${String(pid)} /usr/bin/node ${script} request run REQ-010\n`)).toBe(true);
    expect(alive(`    1 /usr/bin/node ${script} request run REQ-010\n`)).toBe(false);
    expect(alive(`${String(pid)} /usr/bin/node /elsewhere/other.js\n`)).toBe(false);
  });
});
