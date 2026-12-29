import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdtemp, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { describe, expect, it } from "vitest";
import { summaryLines } from "../../../src/cli/commands/schedule.ts";
import { realPorts } from "../../../src/loop/schedule-ports.ts";
import { runSchedule } from "../../../src/loop/schedule-run.ts";
import { scheduleExit, type ScheduleResult } from "../../../src/story/schedule-stop.ts";
import { exists, makeSchedulerFolder, modeOf, snapshot } from "../../support/schedule-lease.ts";
import {
  acceptAtHead,
  age,
  BACKLOG,
  blockedOf,
  childrenNow,
  fakePorts,
  type FakeChild,
  GATES,
  type Harness,
  iso,
  landOnBranch,
  OUTPUT,
  RUNS,
  requestOf,
  runRecord,
  scheduleRecords,
  startClock,
  STEPS,
  toPr,
  withRunRepo,
} from "../../support/schedule-run.ts";
import { linesOf, notOnce, type Origin, refOf, refsOf, withOrigin } from "../../support/origin-repo.ts";
import { gateLine, OTHER_REQUEST_TEXT, put, stepLine, text } from "../../support/schedule-state.ts";
import { leftAfter, tableEnv, until } from "../../support/signals.ts";
import { askedQuestions, screenQuestion } from "../../support/screen-question.ts";
import { commitFile, INTEGRATION_010 } from "../../support/schedule-world.ts";
import { commitOnto, mergeOnto, setBranch } from "../../support/state-branch.ts";
import { appendLine, fx, git, MATH_FILE, MATH_GOOD } from "../../support/story-repo.ts";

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
        // REQ-074/S-6: a run also says, once, that this repository has no `origin`.
        expect(h.lines.filter((line) => !line.includes("origin"))).toEqual([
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

/**
 * The reasons of the ends of REQ-010's build when the clock jumps by `jump` five seconds after its first child started, and
 * that child ends with exit 1 `after` later, with a usage pause recorded if `paused`. Another child fails at once.
 */
async function reasonsAfterJump(jump: number, after: number, paused = false): Promise<{ reasons: unknown[]; lines: string[] }> {
  let found: { reasons: unknown[]; lines: string[] } | undefined;
  await withRunRepo(async ({ root }) => {
    let jumpedAt: number | undefined;
    const h = fakePorts(root, {
      onSpawn: (child, harness) => {
        if (harness.spawns.length > 1) child.end({ exit: 1 });
      },
      onSleep: ({ children, clock }) => {
        const [child] = children;
        if (child === undefined) return;
        if (jumpedAt === undefined) {
          if (clock.now < child.call.at + 5_000) return;
          clock.now += jump;
          jumpedAt = clock.now;
        } else if (clock.now >= jumpedAt + after) {
          const pause = stepLine("REQ-010/S-1", "paused", { until: iso(clock.now + 300_000) });
          child.end({ exit: 1 }, paused ? () => appendLine(root, STEPS, pause) : undefined);
        }
      },
    });
    await runSchedule(root, h.options(), h.ports, h.print);
    const ends = (await scheduleRecords(root)).filter((record) => record["step"] === "schedule_ended");
    found = { reasons: ends.map((record) => record["reason"]), lines: h.lines.filter((line) => line.startsWith("ended ")) };
  });
  if (found === undefined) throw new Error("the run did not end");
  return found;
}

describe("runSchedule: a child that fails after a sleep of the computer", () => {
  it("REQ-074/S-3/AC-3 a failure one minute after a jump of 10 minutes is lost, and a later one, one after a short jump and a pause keep their reason", async () => {
    // the request starts again after its lost end: that second child did not run during the jump, so its failure is its own
    expect(await reasonsAfterJump(600_000, 60_000)).toEqual({
      reasons: ["lost", "failed"],
      lines: ["ended REQ-010 build: lost", "ended REQ-010 build: blocked: failed, exit 1"],
    });
    expect((await reasonsAfterJump(600_000, 360_000)).reasons, "6 minutes after the jump").toEqual(["failed"]);
    expect((await reasonsAfterJump(30_000, 60_000)).reasons, "a jump of 30 seconds").toEqual(["failed"]);
    expect((await reasonsAfterJump(600_000, 60_000, true)).reasons, "a pause").toEqual(["paused"]);
  });
});

/** 10,000 characters, five by five all different. */
function longText(letter: string): string {
  return Array.from({ length: 2_000 }, (_, index) => letter + String(index).padStart(4, "0")).join("");
}

const PRINTING_CHILD = `import { existsSync, readFileSync, writeFileSync } from "node:fs";
const { out, err, started, go } = JSON.parse(readFileSync(new URL(import.meta.url + ".json"), "utf8"));
process.stdout.write(out);
process.stderr.write(err);
writeFileSync(started, "");
const start = Date.now();
setInterval(() => { if (existsSync(go) || Date.now() - start > 60_000) process.exit(1); }, 20);
`;

/** A child that says it started, prints `longText` on each output, waits for the file `go` (a minute at most), then exits 1. */
async function printingChild(dir: string): Promise<{ script: string; started: string; go: string }> {
  const [script, started, go] = [join(dir, "child.mjs"), join(dir, "started"), join(dir, "go")];
  await writeFile(`${script}.json`, JSON.stringify({ out: longText("o"), err: longText("e"), started, go }));
  await writeFile(script, PRINTING_CHILD);
  return { script, started, go };
}

describe("runSchedule: the files of the output", () => {
  it("REQ-074/S-3/AC-5 the output of a child is in two private files while it runs, its last 4,096 characters are printed and the files are gone", async () => {
    await withRunRepo(async ({ root }) => {
      await age(root, GATES);
      const { script, started, go } = await printingChild(join(root, ".."));
      const lines: string[] = [];
      const running = runSchedule(root, { openPr: false, wait: false, maxStarts: 20 }, realPorts({ execPath: process.execPath, script }), (line) => {
        lines.push(line);
      });
      let names: string[];
      const modes: number[] = [];
      try {
        await until("the child", async () => ((await exists(started)) ? true : undefined));
        names = (await readdir(join(root, OUTPUT)).catch(() => [])).sort();
        for (const name of ["", ...names]) if (await exists(join(root, OUTPUT, name))) modes.push(await modeOf(join(root, OUTPUT, name)));
      } finally {
        await writeFile(go, "");
        await running;
      }

      const [first = "", second = ""] = names;
      expect(names).toHaveLength(2);
      expect(first).toMatch(new RegExp(`^${String(process.pid)}-\\d+\\.err$`));
      expect(second).toBe(first.replace(/err$/, "out"));
      expect(modes).toEqual([0o700, 0o600, 0o600]);
      expect(lines.filter((line) => !line.includes("origin"))).toEqual([
        "started REQ-010 build: fx request run REQ-010",
        "ended REQ-010 build: blocked: failed, exit 1",
        `  stdout: ${longText("o").slice(-4096)}`,
        `  stderr: ${longText("e").slice(-4096)}`,
      ]);
      expect(await readdir(join(root, OUTPUT))).toEqual([]);
    });
  });

  it("REQ-074/S-3/AC-5 a link at the place of the folder refuses the run, which starts and records nothing and writes nothing outside", async () => {
    await withRunRepo(async ({ root }) => {
      await age(root, GATES);
      const { script, started, go } = await printingChild(join(root, ".."));
      await writeFile(go, "");
      const outside = await mkdtemp(join(tmpdir(), "fx-outside-"));
      try {
        await makeSchedulerFolder(root);
        await symlink(outside, join(root, OUTPUT));
        const before = await snapshot(outside);
        const result = await runSchedule(root, { openPr: false, wait: false, maxStarts: 20 }, realPorts({ execPath: process.execPath, script }), () => undefined);

        expect(result.outcome).toBe("refused");
        expect(codes(result.problems)).toEqual(["SCHEDULE_LOCK_UNSAFE"]);
        expect(scheduleExit(result)).toBe(1);
        expect(result.started).toEqual([]);
        expect(await exists(started)).toBe(false);
        expect(await scheduleRecords(root)).toEqual([]);
        expect(await snapshot(outside)).toEqual(before);
      } finally {
        await rm(outside, { recursive: true, force: true });
      }
    });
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

/** The reasons of the `schedule_ended` records, in file order. */
async function endReasons(root: string): Promise<unknown[]> {
  return (await scheduleRecords(root)).filter((record) => record["step"] === "schedule_ended").map((record) => record["reason"]);
}

describe("runSchedule: a sleep of the computer, the child it touched and the output of that child", () => {
  it("REQ-074/S-3/AC-3 a child started after the jump, in the same turn of the loop, did not run during it: its failure is failed", async () => {
    await withRunRepo(async ({ root }) => {
      const h = fakePorts(root, {
        onSpawn: () => undefined,
        onSleep: ({ children }) => {
          children.at(-1)?.end({ exit: 1 });
        },
      });
      const ports: typeof h.ports = {
        ...h.ports,
        // the computer sleeps in the turn that starts the first child, just before that child exists
        spawn: (input) => {
          if (h.spawns.length === 0) h.clock.now += 600_000;
          return h.ports.spawn(input);
        },
      };
      await runSchedule(root, h.options(), ports, h.print);

      expect(await endReasons(root)).toEqual(["failed"]);
      expect(h.spawns).toHaveLength(1);
    });
  });

  it("REQ-074/S-3/AC-5 the end that blocks the request as lost prints the output of its child", async () => {
    await withRunRepo(async ({ root }) => {
      const h = fakePorts(root, {
        onSpawn: () => undefined,
        // each child runs during a jump of 10 minutes, then prints and exits 1
        onSleep: ({ children, clock }) => {
          const child = children.at(-1);
          if (child === undefined || child.ended) return;
          const number = String(children.length);
          if (clock.now < child.call.at + 60_000) clock.now += 600_000;
          else child.end({ exit: 1, stdout: `stdout of child ${number}`, stderr: `stderr of child ${number}` });
        },
      });
      await runSchedule(root, h.options(), h.ports, h.print);

      expect(await endReasons(root)).toEqual(["lost", "lost"]);
      const blocking = h.lines.indexOf("ended REQ-010 build: blocked: lost");
      expect(blocking).toBeGreaterThan(-1);
      expect(h.lines.slice(blocking + 1)).toEqual(["  stdout: stdout of child 2", "  stderr: stderr of child 2"]);
    });
  });
});

/** Adds a line to both files, and takes both back once a minute of the scheduler's clock has passed. */
async function addAndTakeBack(root: string, h: Harness): Promise<void> {
  const added = [
    { path: STEPS, record: stepLine("REQ-010/S-1", "reviewed") },
    { path: GATES, record: gateLine("specs", "REQ-010/S-1", "pass") },
  ];
  for (const { path, record } of added) await appendLine(root, path, record);
  const start = h.clock.now;
  await until("a minute of ticks", () => Promise.resolve(h.clock.now >= start + 61_000 ? true : undefined));
  for (const { path, record } of added) {
    const file = join(root, path);
    writeFileSync(file, readFileSync(file, "utf8").replace(`${JSON.stringify(record)}\n`, ""));
  }
}

describe("runSchedule: lines that disappear during a run", () => {
  it("REQ-074/S-5/AC-5 a line that a child takes back stops nothing, and gates.jsonl emptied between two children refuses the next start", async () => {
    await withRunRepo(
      async ({ root }) => {
        const h = fakePorts(root, {
          onSpawn: (child, harness) => {
            const request = requestOf(child.call.argv);
            const first = harness.spawns.length === 1;
            child.end({ exit: 0 }, async () => {
              if (first) await addAndTakeBack(root, harness);
              // The second child leaves its request ready for `acceptance`: there is a next start to refuse.
              await (first ? toPr(root, request) : landOnBranch(root, request));
            });
          },
        });
        let known = 0;
        const result: ScheduleResult = await runSchedule(root, h.options(), h.ports, (line) => {
          h.print(line);
          if (!line.startsWith("ended ") || h.lines.filter((item) => item.startsWith("ended ")).length !== 2) return;
          known = readFileSync(join(root, GATES), "utf8").split("\n").length - 1;
          writeFileSync(join(root, GATES), "");
        });

        expect(result.ended.map((unit) => unit.reason)).toEqual(["done", "done"]);
        expect(h.spawns).toHaveLength(2);
        expect(result.outcome).toBe("refused");
        expect(scheduleExit(result)).toBe(1);
        expect(codes(result.problems)).toEqual(["SCHEDULE_STATE_SHRUNK"]);
        const problem = JSON.stringify(result.problems[0]);
        expect(problem).toContain(GATES);
        expect(known).toBeGreaterThan(0);
        expect(problem).toMatch(new RegExp(`\\b${String(known)}\\b`));
      },
      { others: ["REQ-011"], ceiling: 1 },
    );
  });
});

const MAIN_REF = ".git/refs/heads/main";
const CHECKLIST_010 = ".factory/requests/REQ-010/checklists/acceptance.yaml";
const BREAKDOWN_011 = ".factory/requests/REQ-011/breakdown.md";
const STORY_011 = ".factory/requests/REQ-011/stories/S-1.md";
const PR_URL = "https://github.com/demo/demo/pull/1";

/** The loop of `h` with a real pause at each sleep, so that a real `git fetch` can end beside it. */
function paced(h: Harness): Harness["ports"] {
  return {
    ...h.ports,
    sleep: async (ms) => {
      await h.ports.sleep(ms);
      await pause(2);
    },
  };
}

function commitOf(root: string): string {
  return readFileSync(join(root, MAIN_REF), "utf8").trim();
}

/**
 * REQ-010 with an open pull request that was merged on `origin`: its integration branch is in `origin/main`, and nothing was
 * fetched since. The local records are not committed, nor is the checklist whose text `origin` has. With REQ-011, that one
 * waits for REQ-010 and its breakdown and a change of its story are not committed.
 */
async function mergedOnOrigin(root: string, withSecond: boolean): Promise<{ target: string; local: Readonly<Record<string, string[]>> }> {
  if (withSecond) {
    await put(root, BACKLOG, "format: 1\nafter: { REQ-011: [REQ-010] }\n");
    await git(["add", "-A"], root);
    await git(["commit", "-q", "-m", "backlog"], root);
  }
  await toPr(root, "REQ-010");
  const tip = await git(["rev-parse", "refs/heads/fx/REQ-010/integration"], root);
  await appendLine(root, STEPS, stepLine("REQ-010", "request_checked", { result: "pass", head: tip }));
  await appendLine(root, STEPS, stepLine("REQ-010", "pr_opened", { url: PR_URL, head: tip }));
  const origin = await withOrigin(root);
  const checklist = "format: 1\nstage: acceptance\ntarget: REQ-010\nitems: []\n";
  await put(root, CHECKLIST_010, checklist);
  if (withSecond) {
    await put(root, BREAKDOWN_011, "# Breakdown\n");
    await appendLine(root, STEPS, stepLine("REQ-011", "breakdown_written"));
    await put(root, STORY_011, (await text(root, STORY_011)).replace("Area.\n", "Area. Not committed.\n"));
  }
  const steps = await text(root, STEPS);
  const target = await origin.advance({ [CHECKLIST_010]: checklist, [STEPS]: `${linesOf(steps)[0] ?? ""}\n${JSON.stringify(stepLine("REQ-010/S-1", "reviewed"))}\n` }, tip);
  // A fetch of `main` alone brings neither.
  await git(["tag", "v1", target], origin.bare);
  await git(["branch", "other", target], origin.bare);
  return { target, local: { [STEPS]: linesOf(steps), [GATES]: linesOf(await text(root, GATES)) } };
}

/** The checkout is at `target` with every local record once, and no other ref was made or moved. */
async function expectMoved(root: string, target: string, before: Readonly<Record<string, string>>, local: Readonly<Record<string, string[]>>): Promise<void> {
  expect(await refsOf(root)).toEqual({ ...before, "refs/heads/main": target, "refs/remotes/origin/main": target });
  for (const [path, lines] of Object.entries(local)) expect(await notOnce(root, path, lines), path).toEqual([]);
  expect(await exists(join(root, "packages/kernel/src/req-010.ts"))).toBe(true);
  expect(await git(["status", "--porcelain", "--", "packages", CHECKLIST_010], root)).toBe("");
}

describe("runSchedule: main after a merge on GitHub", () => {
  it("REQ-074/S-6/AC-1 main follows origin, the uncommitted records and specs stay, and the request that waited starts first", async () => {
    await withRunRepo(
      async ({ root }) => {
        const { target, local } = await mergedOnOrigin(root, true);
        const plan = await fx(["schedule", "plan"], root);
        expect(plan.stdout).toMatch(/REQ-010.*wait: merge/);
        const [before, breakdown, story] = [await refsOf(root), await text(root, BREAKDOWN_011), await text(root, STORY_011)];
        const mainAtSpawn: string[] = [];
        const h = fakePorts(root, {
          onSpawn: (child) => {
            mainAtSpawn.push(commitOf(root));
            child.end({ exit: 1 });
          },
        });

        const result: ScheduleResult = await runSchedule(root, h.options(), h.ports, h.print);

        expect(h.spawns.map((call) => requestOf(call.argv)), JSON.stringify(result.problems)).toEqual(["REQ-011"]);
        expect(mainAtSpawn).toEqual([target]);
        expect(result.plan?.delivered).toEqual(["REQ-010"]);
        await expectMoved(root, target, before, local);
        expect(await text(root, BREAKDOWN_011)).toBe(breakdown);
        expect(await text(root, STORY_011)).toBe(story);
      },
      { others: ["REQ-011"], ceiling: 1 },
    );
  });

  it("REQ-074/S-6/AC-1 without a second request the run ends idle with the first delivered", async () => {
    await withRunRepo(async ({ root }) => {
      const { target, local } = await mergedOnOrigin(root, false);
      const before = await refsOf(root);
      const h = fakePorts(root, { onSpawn: toPrAtOnce(root) });

      const result: ScheduleResult = await runSchedule(root, h.options(), h.ports, h.print);

      expect(result.outcome, JSON.stringify(result.problems)).toBe("idle");
      expect(scheduleExit(result)).toBe(0);
      expect(h.spawns).toEqual([]);
      expect(result.plan?.entries).toMatchObject([{ request: "REQ-010", decision: "delivered" }]);
      await expectMoved(root, target, before, local);
    });
  });

  it("REQ-074/S-6/AC-1 a committed checklist that origin changed does not stop the move, and a staged spec with the text of origin stays", async () => {
    const list = "format: 1\nstage: build\ntarget: REQ-010/S-1\nitems: []\n";
    const cases = [
      { path: ".factory/requests/REQ-010/checklists/build-S-1.yaml", committed: list, ahead: `${list}# amended\n` },
      { path: ".factory/requests/REQ-010/breakdown.md", committed: undefined, ahead: "# Breakdown\n" },
    ];
    for (const { path, committed, ahead } of cases) {
      await withRunRepo(async ({ root }) => {
        if (committed !== undefined) await put(root, path, committed);
        await toPr(root, "REQ-010");
        await git(["add", "-A"], root);
        await git(["commit", "-q", "-m", "all committed"], root);
        const origin = await withOrigin(root);
        const target = await origin.advance({ [path]: ahead });
        if (committed === undefined) {
          await put(root, path, ahead);
          await git(["add", path], root);
        }
        const h = fakePorts(root, { onSpawn: toPrAtOnce(root) });

        const result: ScheduleResult = await runSchedule(root, h.options(), h.ports, h.print);

        expect.soft(result.problems, path).toEqual([]);
        expect.soft(result.outcome, path).toBe("idle");
        expect.soft(commitOf(root), path).toBe(target);
        expect.soft(await text(root, path).catch(() => "(missing)"), path).toBe(ahead);
        expect.soft(await git(["status", "--porcelain", "--", path], root), path).toBe("");
      });
    }
  });
});

describe("runSchedule: a checkout that is not behind", () => {
  it("REQ-074/S-6/AC-2 one that is only ahead starts, and so does one without origin, which the run says once", async () => {
    await withRunRepo(async ({ root }) => {
      const alone = fakePorts(root, {
        onSpawn: (child) => {
          child.end({ exit: 0 });
        },
      });
      expect((await runSchedule(root, alone.options(), alone.ports, alone.print)).outcome).toBe("idle");
      expect(alone.spawns).toHaveLength(1);
      expect(alone.lines.filter((line) => line.includes("origin"))).toHaveLength(1);

      const origin = await withOrigin(root);
      const main = commitOf(root);
      const ahead = await commitOnto(root, main, { "docs/x.md": "# X\n" }, "only here");
      await setBranch(root, "main", ahead);
      await git(["reset", "-q", "--mixed"], root);
      await git(["checkout", "-q", "--", "docs/x.md"], root);
      await appendLine(root, STEPS, stepLine("REQ-010", "schedule_resumed"));
      const h = fakePorts(root, { clock: { now: alone.clock.now + 120_000 }, onSpawn: toPrAtOnce(root) });

      const result: ScheduleResult = await runSchedule(root, h.options(), h.ports, h.print);

      expect(result.outcome, JSON.stringify(result.problems)).toBe("idle");
      expect(h.spawns).toHaveLength(1);
      expect(commitOf(root)).toBe(ahead);
      expect(await refOf(root, "refs/remotes/origin/main")).toBe(main);
      expect((await origin.fetches()).length).toBeGreaterThan(0);
    });
  });
});

/** Keeps what went wrong beside the loop: the child still ends, and the test names it. */
function noted(failures: string[]): (error: unknown) => void {
  return (error) => {
    failures.push(String(error));
  };
}

/** Waits until `origin` was asked `more` times again. */
async function askedAgain(origin: Origin, more: number): Promise<void> {
  const before = (await origin.fetches()).length;
  await until("the next fetches", async () => ((await origin.fetches()).length >= before + more ? true : undefined));
}

describe("runSchedule: main while a child runs", () => {
  it("REQ-074/S-6/AC-3 it stays while the child runs, a fetch that fails warns once, and it moves before the next start", async () => {
    await withRunRepo(
      async ({ root }) => {
        const origin = await withOrigin(root);
        const before = commitOf(root);
        const failures: string[] = [];
        const seen = new Set<string>();
        const mainAtSpawn: string[] = [];
        let [target, warned] = ["", 0];
        const warnings = (h: Harness): number => h.lines.filter((line) => /SYNC_FETCH_FAILED|fetch/i.test(line)).length;
        const h = fakePorts(root, {
          onSleep: (harness) => {
            if (harness.children[0]?.ended === false) seen.add(commitOf(root));
          },
          onSpawn: (child, harness) => {
            mainAtSpawn.push(commitOf(root));
            const first = harness.spawns.length === 1;
            void (async () => {
              if (first) {
                target = await origin.advance({ "docs/x.md": "# X\n" });
                await until("the fetch of the new commit", async () => ((await refOf(root, "refs/remotes/origin/main")) === target ? true : undefined));
                await origin.become("down");
                await askedAgain(origin, 4);
                warned = warnings(harness);
              }
            })().catch(noted(failures)).finally(() => {
              child.end({ exit: 0 }, () => toPr(root, requestOf(child.call.argv)));
            });
          },
        });
        const start = h.clock.now;

        const result: ScheduleResult = await runSchedule(root, h.options(), paced(h), h.print);

        expect(failures).toEqual([]);
        expect(await refOf(root, "refs/remotes/origin/main")).toBe(target);
        expect([...seen]).toEqual([before]);
        expect(warned).toBe(1);
        expect(warnings(h)).toBe(1);
        expect(mainAtSpawn).toEqual([before, target]);
        expect(result.outcome).toBe("idle");
        // The first at the start, then at most one a minute.
        expect((await origin.fetches()).length).toBeLessThanOrEqual(1 + Math.ceil((h.clock.now - start) / 60_000));
      },
      { others: ["REQ-011"], ceiling: 1 },
    );
  });

  it("REQ-074/S-6/AC-3 a move that the sync refuses starts nothing more and ends the run refused once the child ended", async () => {
    await withRunRepo(
      async ({ root }) => {
        const origin = await withOrigin(root);
        const before = commitOf(root);
        const failures: string[] = [];
        const h = fakePorts(root, {
          onSpawn: (child) => {
            void (async () => {
              const target = await origin.advance({ "docs/x.md": "# X\n" });
              await put(root, "packages/kernel/src/index.ts", "export const dirty = 1;\n");
              await until("the fetch of the new commit", async () => ((await refOf(root, "refs/remotes/origin/main")) === target ? true : undefined));
            })().catch(noted(failures)).finally(() => {
              child.end({ exit: 0 }, () => toPr(root, requestOf(child.call.argv)));
            });
          },
        });

        const result: ScheduleResult = await runSchedule(root, h.options(), paced(h), h.print);

        expect(failures).toEqual([]);
        expect(result.ended.map((unit) => unit.reason)).toEqual(["done"]);
        expect(h.spawns).toHaveLength(1);
        expect(result.outcome).toBe("refused");
        expect(scheduleExit(result)).toBe(1);
        expect(codes(result.problems)).toEqual(["SYNC_DIRTY"]);
        expect(commitOf(root)).toBe(before);
      },
      { others: ["REQ-011"], ceiling: 1 },
    );
  });

  it("REQ-074/S-6/AC-3 the loop turns beside a fetch without an answer, and the end of the run ends that fetch", async () => {
    await withRunRepo(async ({ root }) => {
      const origin = await withOrigin(root);
      const failures: string[] = [];
      let held = 0;
      const h = fakePorts(root, {
        onSpawn: (child) => {
          void (async () => {
            await origin.become("silent");
            await askedAgain(origin, 1);
            held = (await origin.fetches()).at(-1)?.pid ?? 0;
          })().catch(noted(failures)).finally(() => {
            child.end({ exit: 0 }, () => toPr(root, requestOf(child.call.argv)));
          });
        },
      });
      try {
        const result: ScheduleResult = await runSchedule(root, h.options(), paced(h), h.print);

        expect(failures).toEqual([]);
        expect(held, "the git that asked").toBeGreaterThan(1);
        expect(result.outcome).toBe("idle");
        expect(result.ended.map((unit) => unit.reason)).toEqual(["done"]);
        const pids = (await origin.fetches()).map((fetch) => fetch.pid);
        expect(await leftAfter(pids, performance.now(), 5000)).toEqual([]);
      } finally {
        await origin.become("up");
      }
    });
  });
});

const SYNC_010 = ["request", "sync", "REQ-010"];
const BRANCH_REF = `refs/heads/${INTEGRATION_010}`;

/** The effect of `fx request sync REQ-010`: its integration branch is a merge that has `main`. */
async function takeMain(root: string): Promise<void> {
  await setBranch(root, INTEGRATION_010, await mergeOnto(root, BRANCH_REF, "refs/heads/main", "main is taken"));
}

/** The effect of `fx request pr REQ-010`: a pull request recorded at the head of the integration branch. */
async function recordPr(root: string): Promise<void> {
  await appendLine(root, STEPS, stepLine("REQ-010", "pr_opened", { url: PR_URL, head: await git(["rev-parse", BRANCH_REF], root) }));
}

interface RealRun {
  readonly started: readonly { readonly command: readonly string[] }[];
  readonly ended: readonly { readonly reason: string }[];
}

/** One start of the real `fx schedule run`; no agent can start. */
async function realRun(root: string): Promise<{ readonly code: number; readonly commands: readonly (readonly string[])[]; readonly reasons: readonly string[]; readonly said: string }> {
  const result = await fx(["--json", "schedule", "run", "--max-starts", "1"], root, { FX_CLAUDE_BIN: "/nonexistent/claude", ...tableEnv() });
  const said = result.stdout + result.stderr;
  expect(result.stdout, said).toMatch(/^\{/);
  const document = JSON.parse(result.stdout) as RealRun;
  return { code: result.code, commands: document.started.map((unit) => unit.command), reasons: document.ended.map((unit) => unit.reason), said };
}

async function planOf(root: string): Promise<string> {
  const plan = await fx(["schedule", "plan"], root);
  expect(plan.code, plan.stdout + plan.stderr).toBe(0);
  return plan.stdout;
}

describe("runSchedule: main changed a file of a request that is not merged", () => {
  it("REQ-074/S-8/AC-3 it takes main, accepts the new head, only then opens the pull request, and never moves that branch again", async () => {
    await withRunRepo(async ({ root }) => {
      await toPr(root, "REQ-010");
      await commitFile(root, MATH_FILE, MATH_GOOD);
      let recorded = "";
      const effects: Readonly<Record<string, () => Promise<void>>> = {
        sync: () => takeMain(root),
        accept: () => acceptAtHead(root, "REQ-010"),
        pr: async () => {
          await recordPr(root);
          recorded = await git(["rev-parse", BRANCH_REF], root);
          await commitFile(root, MATH_FILE, `${MATH_GOOD}// again\n`);
        },
      };
      const h = fakePorts(root, {
        onSpawn: (child) => {
          const effect = effects[child.call.argv[1] ?? ""];
          if (effect === undefined) child.end({ exit: 1 });
          else child.end({ exit: 0 }, effect);
        },
      });

      const result: ScheduleResult = await runSchedule(root, h.options({ openPr: true }), h.ports, h.print);

      expect(h.spawns.map((call) => call.argv), JSON.stringify(result.problems)).toEqual([SYNC_010, ["request", "accept", "REQ-010"], ["request", "pr", "REQ-010"]]);
      expect(result.ended.map((unit) => unit.reason)).toEqual(["done", "done", "done"]);
      expect(result.outcome).toBe("idle");
      expect(result.plan?.entries).toMatchObject([{ request: "REQ-010", decision: "wait", reasons: [{ code: "merge" }] }]);
      expect(await git(["rev-parse", BRANCH_REF], root)).toBe(recorded);
    });
  });

  it("REQ-074/S-8/AC-3 the real command ends done for a file of the footprint or of .github, not for another, and blocks on a conflict", { timeout: 120_000 }, async () => {
    for (const path of [MATH_FILE, ".github/workflows/ci.yml"]) {
      await withRunRepo(async ({ root }) => {
        await age(root, GATES);
        await toPr(root, "REQ-010");
        await commitFile(root, "docs/x.md", "# X\n");
        expect(await planOf(root), "a document of main asks for nothing").toMatch(/REQ-010 pr wait: needs-open-pr/);
        await commitFile(root, path, "export {};\n");

        const { commands, reasons, said } = await realRun(root);

        expect(commands, `${path}: ${said}`).toEqual([SYNC_010]);
        expect(reasons, `${path}: ${said}`).toEqual(["done"]);
        await git(["merge-base", "--is-ancestor", "refs/heads/main", BRANCH_REF], root);
        const plan = await planOf(root);
        expect(plan, path).toContain("fx request accept REQ-010");
        expect(plan, path).not.toContain("request pr");
      });
    }

    await withRunRepo(async ({ root }) => {
      await age(root, GATES);
      await toPr(root, "REQ-010");
      const tip = await commitOnto(root, BRANCH_REF, { [MATH_FILE]: MATH_GOOD }, "math of the branch");
      await setBranch(root, INTEGRATION_010, tip);
      await acceptAtHead(root, "REQ-010");
      await commitFile(root, MATH_FILE, "export const pi = 3;\n");

      const conflict = await realRun(root);

      expect(conflict.commands, conflict.said).toEqual([SYNC_010]);
      expect(conflict.reasons, conflict.said).toEqual(["failed"]);
      expect(conflict.said).toContain("REQUEST_SYNC_CONFLICT");
      expect(await git(["rev-parse", BRANCH_REF], root)).toBe(tip);
      expect(await planOf(root)).toMatch(/REQ-010 .*wait: .*blocked/);
      expect((await realRun(root)).commands).toEqual([]);
    });
  });

  it("REQ-074/S-8/AC-3 with an open pull request it starts nothing and waits for the merge, also after a person took main", async () => {
    await withRunRepo(async ({ root }) => {
      await toPr(root, "REQ-010");
      await recordPr(root);
      await commitFile(root, MATH_FILE, MATH_GOOD);
      let now = startClock().now;
      const expectWaits = async (what: string): Promise<void> => {
        const h = fakePorts(root, {
          clock: { now },
          onSpawn: (child) => {
            child.end({ exit: 1 });
          },
        });
        const result: ScheduleResult = await runSchedule(root, h.options({ openPr: true }), h.ports, h.print);
        expect(h.spawns, what).toEqual([]);
        expect(result.outcome, what).toBe("idle");
        expect(result.plan?.entries, what).toMatchObject([{ request: "REQ-010", decision: "wait", reasons: [{ code: "merge" }] }]);
        now = h.clock.now + 120_000;
      };
      await expectWaits("main changed");
      const before = await git(["rev-parse", BRANCH_REF], root);

      const sync = await fx(SYNC_010, root, tableEnv());

      expect(sync.code, sync.stdout + sync.stderr).toBe(0);
      expect(await git(["rev-parse", BRANCH_REF], root)).not.toBe(before);
      await expectWaits("a person took main");
      await commitFile(root, MATH_FILE, `${MATH_GOOD}// again\n`);
      await expectWaits("main changed again");
    });
  });
});
