import { chmodSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { runSchedule } from "../../../src/loop/schedule-run.ts";
import { scheduleExit, type ScheduleResult } from "../../../src/story/schedule-stop.ts";
import { type Clock, exists, LEASE, leaseText } from "../../support/schedule-lease.ts";
import {
  BACKLOG,
  blockedOf,
  childrenNow,
  fakePorts,
  type FakeChild,
  type FakeOptions,
  type Harness,
  landOnBranch,
  MARKER,
  PROJECT,
  requestOf,
  scheduleRecords,
  STEPS,
  startClock,
  toPr,
  withRunRepo,
} from "../../support/schedule-run.ts";
import { REQUEST_TEXT, withPlannerRepo } from "../../support/planner-repo.ts";
import { endWithin, leftAfter, until, withProcesses } from "../../support/signals.ts";
import { fakeClaude, MAIN, PROJECT_FILES, type StoryRepo } from "../../support/story-repo.ts";

const OTHER_TOKEN = "0123456789abcdef0123456789abcdef";

/** REQ-010 ready for `build` and REQ-011 for `acceptance` (built, not accepted), disjoint footprints, ceiling 2. */
async function withStopRepo(fn: (repo: StoryRepo) => Promise<void>): Promise<void> {
  await withRunRepo(
    async (repo) => {
      await landOnBranch(repo.root, "REQ-011");
      await fn(repo);
    },
    { others: ["REQ-011"], ceiling: 2 },
  );
}

/** REQ-010's child ends on `SIGTERM`, REQ-011's only on `SIGKILL`. */
function endOnSignal(pid: number, signal: string, child: FakeChild | undefined): void {
  if (child === undefined) return;
  const request = requestOf(child.call.argv);
  if ((request === "REQ-010" && signal === "SIGTERM") || signal === "SIGKILL") child.end({ exit: null, signal });
}

function createMarker(root: string): void {
  writeFileSync(join(root, MARKER), "", { mode: 0o600 });
}

async function stopRun(root: string, clock: Clock, options: Omit<FakeOptions, "clock">): Promise<{ h: Harness; result: ScheduleResult }> {
  const h = fakePorts(root, { ...options, clock });
  const result = await runSchedule(root, h.options(), h.ports, h.print);
  return { h, result };
}

function signalsSent(h: Harness, signal: string): { pid: number; at: number }[] {
  return h.kills.filter((call) => call.signal === signal).map(({ pid, at }) => ({ pid, at }));
}

/**
 * What a stop of the two children does: `SIGTERM` to both groups, `SIGKILL` to REQ-011's within `killWithin` of it (and,
 * after the grace, to REQ-011's only: REQ-010's ended on `SIGTERM`), both `stopped`.
 */
async function expectStopped(root: string, h: Harness, result: ScheduleResult, killWithin: readonly [number, number]): Promise<void> {
  expect(h.spawns.map((call) => requestOf(call.argv))).toEqual(["REQ-010", "REQ-011"]);
  const [ten, eleven] = h.spawns;
  const terms = signalsSent(h, "SIGTERM");
  expect(terms.map((call) => call.pid).sort()).toEqual([ten?.pid, eleven?.pid].sort());
  const kills = signalsSent(h, "SIGKILL");
  if (killWithin[0] > 0) expect(kills.map((call) => call.pid)).toEqual([eleven?.pid]);
  const killEleven = kills.find((call) => call.pid === eleven?.pid);
  const termAt = Math.min(...terms.map((call) => call.at));
  expect(killEleven?.at ?? 0).toBeGreaterThanOrEqual(termAt + killWithin[0]);
  expect(killEleven?.at ?? Infinity).toBeLessThanOrEqual(termAt + killWithin[1]);

  const ends = (await scheduleRecords(root)).filter((record) => record["step"] === "schedule_ended").slice(-2);
  expect(ends.map((record) => [record["target"], record["reason"]]).sort()).toEqual([
    ["REQ-010", "stopped"],
    ["REQ-011", "stopped"],
  ]);
  expect(await blockedOf(root, "REQ-010", h.clock)).toBeUndefined();
  expect(await blockedOf(root, "REQ-011", h.clock)).toBeUndefined();
  expect(await exists(join(root, LEASE))).toBe(false);
  expect(await exists(join(root, MARKER))).toBe(false);
  expect(result.outcome).toBe("stopped");
  expect(result.problems).toEqual([]);
  expect(scheduleExit(result)).toBe(0);
}

describe("runSchedule: a stop", () => {
  it("REQ-033/S-9/AC-4 the marker sends SIGTERM to both groups, SIGKILL after the grace, and blocks nothing", async () => {
    await withStopRepo(async ({ root }) => {
      const { h, result } = await stopRun(root, startClock(), {
        onSpawn: (_child, harness) => {
          if (harness.spawns.length === 2) createMarker(root);
        },
        onKill: (pid, signal, child) => {
          endOnSignal(pid, signal, child);
        },
      });
      await expectStopped(root, h, result, [10_000, 11_000]);
    });

    // a run ended by an uncaught error leaves no child behind: its groups get SIGTERM, which lets them end their engines, or the exit handler that sends it stays
    await withStopRepo(async ({ root }) => {
      const before = process.listenerCount("exit");
      const h = fakePorts(root, {
        clock: startClock(),
        onSpawn: (child, harness) => {
          if (harness.spawns.length !== 2) return;
          // steps.jsonl can no longer be written: recording REQ-011's end throws while REQ-010's child still runs
          chmodSync(join(root, STEPS), 0o444);
          child.end({ exit: 0 });
        },
      });
      try {
        await expect(runSchedule(root, h.options(), h.ports, h.print)).rejects.toThrow();
      } finally {
        chmodSync(join(root, STEPS), 0o644);
      }
      const running = h.spawns.find((call) => requestOf(call.argv) === "REQ-010");
      expect(running).toBeDefined();
      expect(h.children.find((child) => child.pid === running?.pid)?.ended).toBe(false);
      expect(signalsSent(h, "SIGKILL")).toEqual([]);
      const killed = h.kills.some((call) => call.pid === running?.pid && call.signal === "SIGTERM");
      const exitHandlerLeft = process.listenerCount("exit") > before;
      expect({ killed, exitHandlerLeft }).not.toEqual({ killed: false, exitHandlerLeft: false });
    });
  });

  it("REQ-033/S-9/AC-4 a lease replaced by another scheduler starts nothing more, ends the children and leaves that lease alone", async () => {
    await withStopRepo(async ({ root }) => {
      const replacement = leaseText({ token: OTHER_TOKEN, pid: process.pid, host: "h1" });
      const { h, result } = await stopRun(root, startClock(), {
        onSpawn: (_child, harness) => {
          if (harness.spawns.length !== 1) return;
          rmSync(join(root, LEASE));
          writeFileSync(join(root, LEASE), replacement, { mode: 0o600 });
        },
        onKill: (pid, signal, child) => {
          endOnSignal(pid, signal, child);
        },
      });

      expect(h.spawns.map((call) => requestOf(call.argv))).toEqual(["REQ-010"]);
      expect(signalsSent(h, "SIGTERM").map((call) => call.pid)).toEqual([h.spawns[0]?.pid]);
      expect(result.outcome).toBe("lost");
      expect(result.problems.map((item) => item.code)).toEqual(["SCHEDULE_LOCK_LOST"]);
      expect(readFileSync(join(root, LEASE), "utf8")).toBe(replacement);
      expect(scheduleExit(result)).toBe(1);
    });
  });

  it("REQ-033/S-9/AC-4 SIGTERM and SIGHUP received by the scheduler act as the marker", async () => {
    await withStopRepo(async ({ root }) => {
      const clock = startClock();
      for (const signal of ["SIGTERM", "SIGHUP"]) {
        clock.now += 120_000;
        const { h, result } = await stopRun(root, clock, {
          onSpawn: (_child, harness) => {
            if (harness.spawns.length === 2) harness.signal(signal);
          },
          onKill: (pid, sent, child) => {
            endOnSignal(pid, sent, child);
          },
        });
        await expectStopped(root, h, result, [10_000, 11_000]);
      }
    });
  });

  it("REQ-033/S-9/AC-4 a second SIGTERM sends SIGKILL at once", async () => {
    await withStopRepo(async ({ root }) => {
      let second = false;
      const { h, result } = await stopRun(root, startClock(), {
        onSpawn: (_child, harness) => {
          if (harness.spawns.length === 2) harness.signal("SIGTERM");
        },
        onKill: (pid, signal, child, harness) => {
          if (signal === "SIGTERM" && !second) {
            second = true;
            harness.signal("SIGTERM");
          }
          endOnSignal(pid, signal, child);
        },
      });
      await expectStopped(root, h, result, [0, 1_000]);
    });
  });

  it("REQ-033/S-9/AC-4 a child still there after SIGKILL is given up on, kept in children.json and reported", async () => {
    await withStopRepo(async ({ root }) => {
      const { h, result } = await stopRun(root, startClock(), {
        onSpawn: (_child, harness) => {
          if (harness.spawns.length === 2) createMarker(root);
        },
      });

      const termAt = Math.min(...signalsSent(h, "SIGTERM").map((call) => call.at));
      const kills = signalsSent(h, "SIGKILL");
      expect(kills).toHaveLength(2);
      const killAt = Math.min(...kills.map((call) => call.at));
      expect(killAt).toBeGreaterThanOrEqual(termAt + 10_000);
      expect(h.clock.now).toBeGreaterThanOrEqual(killAt + 5_000);
      expect(h.clock.now).toBeLessThanOrEqual(killAt + 6_000);

      const ends = (await scheduleRecords(root)).filter((record) => record["step"] === "schedule_ended");
      expect(ends.map((record) => [record["target"], record["reason"], record["exit"]]).sort()).toEqual([
        ["REQ-010", "stopped", null],
        ["REQ-011", "stopped", null],
      ]);
      expect((childrenNow(root)?.children ?? []).map((entry) => entry["pid"]).sort()).toEqual(h.spawns.map((call) => call.pid).sort());
      expect(result.outcome).toBe("stopped");
      expect(result.problems.map((item) => item.code)).toContain("SCHEDULE_CHILD_RUNNING");
      expect(scheduleExit(result)).toBe(1);
    });
  });

  it("REQ-033/S-9/AC-4 a child that ended with progress just before the marker was seen is recorded done", async () => {
    await withStopRepo(async ({ root }) => {
      const { h, result } = await stopRun(root, startClock(), {
        onSpawn: (_child, harness) => {
          if (harness.spawns.length !== 2) return;
          harness.children[0]?.end({ exit: 0 }, async () => {
            await toPr(root, "REQ-010");
            createMarker(root);
          });
        },
        onKill: (pid, signal, child) => {
          endOnSignal(pid, signal, child);
        },
      });

      expect(h.spawns).toHaveLength(2);
      expect(signalsSent(h, "SIGTERM").map((call) => call.pid)).toEqual([h.spawns[1]?.pid]);
      const ends = (await scheduleRecords(root)).filter((record) => record["step"] === "schedule_ended");
      expect(ends.map((record) => [record["target"], record["reason"], record["exit"]]).sort()).toEqual([
        ["REQ-010", "done", 0],
        ["REQ-011", "stopped", null],
      ]);
      expect(result.outcome).toBe("stopped");
    });

    // REQ-011's child ends while REQ-010's end is being recorded, then the marker is seen: REQ-011 is still recorded by its end
    await withStopRepo(async ({ root }) => {
      let ten: FakeChild | undefined;
      let eleven: FakeChild | undefined;
      const h = fakePorts(root, {
        clock: startClock(),
        onSpawn: (child) => {
          if (requestOf(child.call.argv) === "REQ-010") ten = child;
          else {
            eleven = child;
            // REQ-011's stage does its work (it reaches `pr`), then REQ-010's child fails
            void toPr(root, "REQ-011").then(() => ten?.end({ exit: 1 }));
          }
        },
      });
      const print = (line: string): void => {
        h.print(line);
        if (!line.startsWith("ended REQ-010")) return;
        // REQ-011's child exits 0 with progress, then a person runs `fx schedule stop`
        eleven?.end({ exit: 0 });
        createMarker(root);
      };
      const result = await runSchedule(root, h.options(), h.ports, print);

      const end = (await scheduleRecords(root)).find((record) => record["step"] === "schedule_ended" && record["target"] === "REQ-011");
      expect(end?.["reason"]).toBe("done");
      expect(h.kills.filter((call) => call.pid === eleven?.pid).map((call) => call.signal)).toEqual([]);
      expect(result.outcome).toBe("stopped");
    });
  });
});

/** A bug of a component without screens, in the backlog: its first stage is the breakdown, a spec stage. */
const BUG_TEXT = REQUEST_TEXT.replace("type: feature", "type: bug");
const BUG_FILES = {
  [PROJECT]: (PROJECT_FILES[PROJECT] ?? "").replace("    path: packages/kernel\n", "    path: packages/kernel\n    has_screens: false\n"),
  [BACKLOG]: "format: 1\norder: [REQ-010]\n",
};
const SCHEDULER = fileURLToPath(new URL("../../support/scheduler-process.ts", import.meta.url));

/** A scheduler that breaks at `place` while the engine of a spec stage runs: the error ends it, the engine and the child are gone within 8 seconds. */
async function expectNoEngineLeft(place: "loop" | "timer"): Promise<void> {
  await withPlannerRepo(
    async ({ parent, root }) => {
      await withProcesses(async (processes) => {
        const fake = await fakeClaude(join(parent, "fake"), [{ stream: [], linger: 120_000 }]);
        const fault = join(parent, "fault");
        const scheduler = processes.start([MAIN, place, fault], root, fake.env, SCHEDULER);
        const engine = await until("the engine", async () => {
          const pid = (await fake.calls()).find((call) => "prompt" in call)?.["pid"];
          return typeof pid === "number" ? pid : undefined;
        });
        const child = Number(childrenNow(root)?.children[0]?.["pid"]);
        expect(child).toBeGreaterThan(0);
        processes.add(engine, child);

        const failedAt = performance.now();
        await writeFile(fault, "");
        const end = await endWithin(scheduler, failedAt, 8000);

        expect(await leftAfter([child, engine], failedAt, 8000), "the child and its engine").toEqual([]);
        expect(end).toEqual({ code: 1, signal: null });
        expect(scheduler.output()).toContain(`the ${place} broke`);
        expect((childrenNow(root)?.children ?? []).map((entry) => entry["pid"])).toEqual([child]);
      });
    },
    BUG_TEXT,
    BUG_FILES,
  );
}

describe("a scheduler that fails", () => {
  it("REQ-074/S-3/AC-6 an error of the loop ends the child and its engine, and the scheduler exits with it", async () => {
    await expectNoEngineLeft("loop");
  });

  it("REQ-074/S-3/AC-6 an error outside of the loop ends them too, from the exit handler", async () => {
    await expectNoEngineLeft("timer");
  });
});
