import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { summaryLines } from "../../../src/cli/commands/schedule.ts";
import { runSchedule } from "../../../src/loop/schedule-run.ts";
import { scheduleExit, type ScheduleResult } from "../../../src/story/schedule-stop.ts";
import {
  BACKLOG,
  blockedOf,
  childrenNow,
  fakePorts,
  type FakeChild,
  type Harness,
  iso,
  RUNS,
  requestOf,
  runRecord,
  scheduleRecords,
  STEPS,
  toPr,
  withRunRepo,
} from "../../support/schedule-run.ts";
import { OTHER_REQUEST_TEXT, put, stepLine } from "../../support/schedule-state.ts";
import { askedQuestions, screenQuestion } from "../../support/screen-question.ts";
import { appendLine, fx } from "../../support/story-repo.ts";

const BUILD_010 = ["request", "run", "REQ-010"];

function codes(problems: readonly { readonly code: string }[]): string[] {
  return problems.map((item) => item.code);
}

/** A child that exits 0 at once with the effect of moving its request to `pr`. */
function toPrAtOnce(root: string): (child: FakeChild) => void {
  return (child) => {
    child.end({ exit: 0 }, () => toPr(root, requestOf(child.call.argv)));
  };
}

describe("runSchedule: a request that fails", () => {
  it("REQ-033/S-9/AC-2 a request that fails is blocked, the others carry on, and the lines and the result say so", async () => {
    await withRunRepo(
      async ({ root }) => {
        await put(root, BACKLOG, "format: 1\nafter: { REQ-012: [REQ-010] }\n");
        const h = fakePorts(root, {
          onSpawn: (child) => {
            const request = requestOf(child.call.argv);
            if (request === "REQ-010") child.end({ exit: 1, stdout: "out of REQ-010", stderr: "error of REQ-010" });
            else child.end({ exit: 0 }, () => toPr(root, request));
          },
        });

        const result: ScheduleResult = await runSchedule(root, h.options(), h.ports, h.print);

        expect(h.spawns.map((call) => call.argv)).toEqual([BUILD_010, ["request", "run", "REQ-011"]]);
        expect(result.started).toEqual([
          { request: "REQ-010", stage: "build", command: BUILD_010 },
          { request: "REQ-011", stage: "build", command: ["request", "run", "REQ-011"] },
        ]);
        expect(result.ended.map((unit) => [unit.request, unit.stage, unit.reason, unit.exit])).toEqual([
          ["REQ-010", "build", "failed", 1],
          ["REQ-011", "build", "done", 0],
        ]);
        expect(result.ended[0]?.output).toEqual({ stdout: "out of REQ-010", stderr: "error of REQ-010" });
        expect(result.ended[1]?.output).toBeUndefined();
        expect(h.lines).toEqual([
          "started REQ-010 build: fx request run REQ-010",
          "ended REQ-010 build: blocked: failed, exit 1",
          "  stdout: out of REQ-010",
          "  stderr: error of REQ-010",
          "started REQ-011 build: fx request run REQ-011",
          "ended REQ-011 build: done",
        ]);

        const twelve = result.plan?.entries.find((entry) => entry.request === "REQ-012");
        expect(twelve?.decision).toBe("wait");
        expect(twelve?.reasons).toEqual([{ code: "after", detail: "REQ-010 (blocked)" }]);
        const summary = summaryLines(result);
        expect(summary).toContain("waiting:");
        expect(summary).toContain("  3. REQ-012 build wait: after REQ-010 (blocked)");
        expect(summary.at(-1)).toBe("schedule idle: 2 started, 2 ended");

        expect(result.outcome).toBe("idle");
        expect(result.problems).toEqual([]);
        expect(scheduleExit(result)).toBe(1);
        expect(await blockedOf(root, "REQ-010", h.clock)).toBe("build failed");
        expect(await blockedOf(root, "REQ-011", h.clock)).toBeUndefined();
      },
      { others: ["REQ-011", "REQ-012"], ceiling: 1 },
    );
  });

  it("REQ-033/S-9/AC-2 a child gets the unit, the root and the token, is listed while it runs, and a blocked request waits for its resume", async () => {
    await withRunRepo(
      async ({ root }) => {
        await put(root, BACKLOG, "format: 1\nafter: { REQ-012: [REQ-010] }\n");
        const first = fakePorts(root, {
          onSpawn: (child) => {
            const request = requestOf(child.call.argv);
            if (request === "REQ-010") child.end({ exit: 1 });
            else child.end({ exit: 0 }, () => toPr(root, request));
          },
        });
        await runSchedule(root, first.options(), first.ports, first.print);

        expect(first.spawns).toHaveLength(2);
        for (const call of first.spawns) {
          expect(call.cwd).toBe(root);
          expect(call.token).toMatch(/^[0-9a-f]{32}$/);
          expect(call.env).toEqual({ ...process.env, FACTORY_SCHEDULED_BY: call.token });
          const listed = call.childrenAtEnd;
          expect(listed?.token).toBe(call.token);
          expect(listed?.children.map((entry) => [entry["request"], entry["stage"], entry["argv"], entry["pid"]])).toEqual([
            [requestOf(call.argv), "build", call.argv, call.pid],
          ]);
          const startedAt = String(listed?.children[0]?.["startedAt"]);
          expect(new Date(Date.parse(startedAt)).toISOString()).toBe(startedAt);
        }
        expect(first.spawns[1]?.childrenAtSpawn?.children ?? []).toEqual([]);
        expect(childrenNow(root)?.children ?? []).toEqual([]);

        const second = fakePorts(root, { clock: { now: first.clock.now + 120_000 }, onSpawn: toPrAtOnce(root) });
        const idle: ScheduleResult = await runSchedule(root, second.options(), second.ports, second.print);
        expect(second.spawns).toEqual([]);
        expect(idle.outcome).toBe("idle");
        expect(scheduleExit(idle)).toBe(0);

        await appendLine(root, STEPS, stepLine("REQ-010", "schedule_resumed"));
        const third = fakePorts(root, { clock: { now: second.clock.now + 120_000 }, onSpawn: toPrAtOnce(root) });
        const resumed: ScheduleResult = await runSchedule(root, third.options(), third.ports, third.print);
        expect(third.spawns.map((call) => call.argv)).toEqual([BUILD_010]);
        expect(resumed.ended.map((unit) => [unit.request, unit.reason])).toEqual([["REQ-010", "done"]]);
      },
      { others: ["REQ-011", "REQ-012"], ceiling: 1 },
    );
  });
});

/** The one `schedule_ended` record of the run. */
async function endedRecord(root: string): Promise<Record<string, unknown>> {
  const ends = (await scheduleRecords(root)).filter((record) => record["step"] === "schedule_ended");
  expect(ends).toHaveLength(1);
  return ends[0] ?? {};
}

describe("runSchedule: how a unit ended", () => {
  it("REQ-033/S-9/AC-3 a stage that exits 0 and moves nothing ends no-progress and blocks the request", async () => {
    await withRunRepo(async ({ root }) => {
      const h = fakePorts(root, {
        onSpawn: (child) => {
          child.end({ exit: 0 });
        },
      });
      const result: ScheduleResult = await runSchedule(root, h.options(), h.ports, h.print);

      expect(h.spawns).toHaveLength(1);
      const record = await endedRecord(root);
      expect(record["reason"]).toBe("no-progress");
      expect(record["exit"]).toBe(0);
      expect(await blockedOf(root, "REQ-010", h.clock)).toBe("build no-progress");
      expect(result.ended[0]?.reason).toBe("no-progress");
      expect(scheduleExit(result)).toBe(1);
    });
  });

  it("REQ-033/S-9/AC-3 a stage that pauses on the usage limit is named paused, blocks nothing, and is started again after the reset with --wait", async () => {
    await withRunRepo(async ({ root }) => {
      let until = "";
      const h = fakePorts(root, {
        onSpawn: (child) => {
          until = iso(h.clock.now + 300_000);
          child.end({ exit: 1 }, () => appendLine(root, STEPS, stepLine("REQ-010/S-1", "paused", { until })));
        },
      });
      const result: ScheduleResult = await runSchedule(root, h.options(), h.ports, h.print);

      const record = await endedRecord(root);
      expect(record["reason"]).toBe("paused");
      expect(record["codes"]).toEqual(["USAGE_LIMIT"]);
      expect(await blockedOf(root, "REQ-010", h.clock)).toBeUndefined();
      expect(result.outcome).toBe("idle");
      expect(result.pausedUntil).toBe(until);
      expect(h.lines).toContain(`paused until ${until}`);
      expect(scheduleExit(result)).toBe(0);

      const again = fakePorts(root, {
        clock: { now: h.clock.now },
        onSpawn: (child) => {
          child.end({ exit: 0 });
        },
      });
      await runSchedule(root, again.options({ wait: true }), again.ports, again.print);
      expect(again.spawns.map((call) => call.argv)).toEqual([BUILD_010]);
      const restart = again.spawns[0]?.at ?? 0;
      expect(restart).toBeGreaterThanOrEqual(Date.parse(until));
      expect(restart).toBeLessThanOrEqual(Date.parse(until) + 1000);
      const before = again.sleeps.filter((item) => item.at < restart);
      expect(before.length).toBeGreaterThan(0);
      for (const item of again.sleeps) expect(item.ms).toBeLessThanOrEqual(1000);
    });
  });

  it("REQ-033/S-9/AC-3 a stage that fails past the request's cost cap is named cap and blocks the request", async () => {
    await withRunRepo(
      async ({ root }) => {
        const h = fakePorts(root, {
          onSpawn: (child) => {
            child.end({ exit: 1 }, () => appendLine(root, RUNS, runRecord("REQ-010/S-1", 6, iso(h.clock.now))));
          },
        });
        const result: ScheduleResult = await runSchedule(root, h.options(), h.ports, h.print);

        const record = await endedRecord(root);
        expect(record["reason"]).toBe("cap");
        expect(record["codes"]).toEqual(["COST_CAP_REACHED"]);
        expect(await blockedOf(root, "REQ-010", h.clock)).toBe("build cap");
        expect(scheduleExit(result)).toBe(1);
      },
      { caps: ["  request: 5"] },
    );
  });

  it("REQ-033/S-9/AC-3 the spend of a landed story over its cap is not read: the stage that fails is named failed", async () => {
    await withRunRepo(
      async ({ root }) => {
        await appendLine(root, STEPS, stepLine("REQ-010/S-1", "landed"));
        await appendLine(root, RUNS, runRecord("REQ-010/S-1", 4, "2026-12-07T10:00:00.000Z"));
        const h = fakePorts(root, {
          onSpawn: (child) => {
            child.end({ exit: 1, stdout: "it broke" });
          },
        });
        const result: ScheduleResult = await runSchedule(root, h.options(), h.ports, h.print);

        const record = await endedRecord(root);
        expect(record["reason"]).toBe("failed");
        expect(record["codes"]).toBeUndefined();
        expect(result.ended[0]?.reason).toBe("failed");
        expect(result.ended[0]?.output?.stdout).toBe("it broke");
        expect(await blockedOf(root, "REQ-010", h.clock)).toBe("build failed");
      },
      { caps: ["  story: 3", "  request: 100"] },
    );
  });
});

describe("runSchedule: the bound, a later problem and the deferral", () => {
  it("REQ-033/S-9/AC-5 the bound reached on the last unit of work ends idle", async () => {
    await withRunRepo(
      async ({ root }) => {
        const h = fakePorts(root, { onSpawn: toPrAtOnce(root) });
        const result: ScheduleResult = await runSchedule(root, h.options({ maxStarts: 2 }), h.ports, h.print);

        expect(h.spawns).toHaveLength(2);
        expect(result.outcome).toBe("idle");
        expect(result.problems).toEqual([]);
        expect(scheduleExit(result)).toBe(0);
      },
      { others: ["REQ-011"] },
    );
  });

  it("REQ-033/S-9/AC-5 the bound reached with a unit left ends max-starts", async () => {
    await withRunRepo(
      async ({ root }) => {
        const h = fakePorts(root, { onSpawn: toPrAtOnce(root) });
        const result: ScheduleResult = await runSchedule(root, h.options({ maxStarts: 2 }), h.ports, h.print);

        expect(h.spawns.map((call) => requestOf(call.argv))).toEqual(["REQ-010", "REQ-011"]);
        expect(result.outcome).toBe("max-starts");
        expect(codes(result.problems)).toEqual(["SCHEDULE_MAX_STARTS"]);
        expect(result.ended.map((unit) => unit.reason)).toEqual(["done", "done"]);
        expect(scheduleExit(result)).toBe(1);
      },
      { others: ["REQ-011", "REQ-012"] },
    );
  });

  it("REQ-033/S-9/AC-5 a backlog broken while a child runs starts nothing more, does not signal it, and records its end", async () => {
    await withRunRepo(
      async ({ root }) => {
        let running: FakeChild | undefined;
        const h: Harness = fakePorts(root, {
          onSpawn: (child) => {
            running = child;
            writeFileSync(join(root, BACKLOG), "format: 1\norder: [REQ-099]\n");
          },
          onSleep: (harness) => {
            const child = running;
            if (child !== undefined && harness.clock.now >= child.call.at + 40_000) child.end({ exit: 0 }, () => toPr(root, "REQ-010"));
          },
        });
        const result: ScheduleResult = await runSchedule(root, h.options(), h.ports, h.print);

        expect(h.spawns.map((call) => call.argv)).toEqual([BUILD_010]);
        expect(h.kills).toEqual([]);
        expect(result.ended.map((unit) => [unit.request, unit.reason])).toEqual([["REQ-010", "done"]]);
        const ends = (await scheduleRecords(root)).filter((record) => record["step"] === "schedule_ended");
        expect(ends.map((record) => [record["target"], record["reason"]])).toEqual([["REQ-010", "done"]]);
        expect(result.outcome).toBe("refused");
        expect(codes(result.problems)).toContain("BACKLOG_UNKNOWN_REQUEST");
        expect(scheduleExit(result)).toBe(1);
      },
      { others: ["REQ-011"], ceiling: 1 },
    );
  });

  it("REQ-033/S-9/AC-5 a record of another command 12 s old defers the unit 48 s, and one older than 60 s does not", async () => {
    await withRunRepo(
      async ({ root }) => {
        const h = fakePorts(root, { onSpawn: toPrAtOnce(root) });
        const start = h.clock.now;
        await appendLine(root, STEPS, { ...stepLine("REQ-010/S-1", "red"), at: iso(start - 12_000) });
        await appendLine(root, STEPS, { ...stepLine("REQ-011/S-1", "red"), at: iso(start - 61_000) });

        await runSchedule(root, h.options(), h.ports, h.print);

        expect(h.lines.filter((line) => line.startsWith("deferred "))).toEqual(["deferred REQ-010: written 12 s ago by another command"]);
        expect(h.lines.filter((line) => line.startsWith("deferred REQ-011"))).toEqual([]);
        const eleven = h.spawns.find((call) => requestOf(call.argv) === "REQ-011");
        const ten = h.spawns.find((call) => requestOf(call.argv) === "REQ-010");
        expect(eleven?.at).toBe(start);
        expect(ten?.at ?? 0).toBeGreaterThanOrEqual(start + 48_000);
        expect(ten?.at ?? 0).toBeLessThanOrEqual(start + 49_000);
        for (const item of h.sleeps) expect(item.ms).toBeLessThanOrEqual(1000);
      },
      { others: ["REQ-011"], ceiling: 2 },
    );
  });
});

/** The output of a `fx` command that ends well. */
async function printed(root: string, args: readonly string[]): Promise<string> {
  const result = await fx(args, root);
  expect(result.code, result.stdout + result.stderr).toBe(0);
  return result.stdout;
}

/** A bug written by hand that says nothing about screens. */
const BUG = OTHER_REQUEST_TEXT.replace("type: feature", "type: bug").replace(/\n- S-\d.*/g, "\nNone yet.");

describe("runSchedule: a bug in doubt", () => {
  it("REQ-066/S-3/AC-5 a lock left on the questions file ends the run with a problem that names it, and kills no running unit", async () => {
    await withRunRepo(async ({ root }) => {
      let running: FakeChild | undefined;
      const h: Harness = fakePorts(root, {
        onSpawn: (child) => {
          running = child;
          mkdirSync(join(root, ".factory/requests/REQ-011"), { recursive: true });
          writeFileSync(join(root, ".factory/requests/REQ-011/request.md"), BUG);
          writeFileSync(join(root, BACKLOG), "format: 1\norder: [REQ-011]\n");
          mkdirSync(join(root, ".factory/state/questions.lock"));
        },
        onSleep: (harness) => {
          const child = running;
          if (child !== undefined && harness.clock.now >= child.call.at + 40_000) child.end({ exit: 0 }, () => toPr(root, "REQ-010"));
        },
      });
      const result: ScheduleResult = await runSchedule(root, h.options(), h.ports, h.print);

      expect(h.spawns.map((call) => call.argv)).toEqual([BUILD_010]);
      expect(h.kills).toEqual([]);
      expect(result.ended.map((unit) => [unit.request, unit.reason])).toEqual([["REQ-010", "done"]]);
      expect(result.outcome).toBe("refused");
      expect(codes(result.problems)).toEqual(["SCHEDULE_QUESTION"]);
      expect(result.problems[0]?.message).toMatch(/REQ-011 .*questions\.lock/);

      // The lock is still there: the next run is refused at its first tick, and starts nothing.
      const again = fakePorts(root, {
        onSpawn: (child) => {
          child.end({ exit: 1 });
        },
      });
      const second: ScheduleResult = await runSchedule(root, again.options(), again.ports, again.print);
      expect(again.spawns).toEqual([]);
      expect(second.outcome).toBe("refused");
      expect(codes(second.problems)).toEqual(["SCHEDULE_QUESTION"]);
    });
  }, 90_000);

  it("REQ-066/S-3/AC-5 a bug written by hand is asked about once, starts nothing, and goes on after the answer", async () => {
    await withRunRepo(async ({ root }) => {
      await toPr(root, "REQ-010");
      await put(root, ".factory/requests/REQ-011/request.md", BUG);
      // Not in the backlog and with no record: the scheduler ignores it, and asks nothing about it.
      await put(root, ".factory/requests/REQ-012/request.md", BUG.replace("id: REQ-011", "id: REQ-012"));
      await put(root, BACKLOG, "format: 1\norder: [REQ-011]\n");

      expect(await printed(root, ["schedule", "status", "REQ-011"])).toContain("REQ-011: design open -> waiting for the person: screen answer");
      expect(await askedQuestions(root)).toEqual([]);

      for (const time of ["first", "second"]) {
        const h = fakePorts(root, {
          onSpawn: (child) => {
            child.end({ exit: 1 });
          },
        });
        const result: ScheduleResult = await runSchedule(root, h.options(), h.ports, h.print);
        expect(h.spawns, time).toEqual([]);
        expect(result.outcome, time).toBe("idle");
        expect(scheduleExit(result), time).toBe(0);
        expect(await askedQuestions(root), time).toEqual([screenQuestion("REQ-011")]);
      }

      await printed(root, ["question", "answer", "Q-REQ-011-1", "--text", "unchanged"]);
      expect(await printed(root, ["schedule", "status", "REQ-011"])).toContain("  stages: design=skipped ");
      const plan = await printed(root, ["schedule", "plan"]);
      expect(plan).toContain("REQ-011 breakdown start -> fx spec breakdown REQ-011");
      expect(plan).not.toContain("blocked");
    });
  }, 60_000);
});
