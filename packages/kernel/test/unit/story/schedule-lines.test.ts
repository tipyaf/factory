import { describe, expect, it } from "vitest";
import {
  earliestPause,
  endedLines,
  latestAt,
  latestOfRequests,
  parseCommandEntry,
  resultProblemLine,
  startedLine,
  summaryLines,
  turnWaitLine,
} from "../../../src/story/schedule-lines.ts";
import type { PlanEntry, PlanReason, SchedulePlan } from "../../../src/story/schedule-plan.ts";
import type { EndedUnit, ScheduleResult, StartedUnit } from "../../../src/story/schedule-stop.ts";

const STARTED: StartedUnit = { request: "REQ-001", stage: "build", command: ["request", "run", "REQ-001"] };

function ended(fields: Pick<EndedUnit, "reason" | "exit" | "output">): EndedUnit {
  return { request: "REQ-001", stage: "build", ...fields };
}

function entry(request: string, fields: Partial<PlanEntry>): PlanEntry {
  return { request, stage: "build", decision: "wait", reasons: [], groups: [], ...fields };
}

const STARTS = entry("REQ-002", { decision: "start" });

function plan(entries: readonly PlanEntry[]): SchedulePlan {
  const start = entries
    .filter((item) => item.decision === "start")
    .map((item) => ({ request: item.request, stage: "build" as const, argv: ["request", "run", item.request], exclusive: false }));
  return { entries, start, deviations: [], delivered: [], ignored: [] };
}

function result(fields: Partial<ScheduleResult>): ScheduleResult {
  return { outcome: "idle", started: [], ended: [], pausedUntil: null, problems: [], plan: null, ...fields };
}

/** A plan whose entries wait for the given reasons, one list per entry, after an entry that starts. */
function waitingPlan(...reasons: readonly (readonly PlanReason[])[]): SchedulePlan {
  return plan([STARTS, ...reasons.map((list, index) => entry(`REQ-10${String(index)}`, { reasons: list }))]);
}

describe("startedLine and endedLines", () => {
  it("REQ-058/S-1/AC-1 gives one line for a started unit and for a unit that ended without a block", () => {
    expect(startedLine(STARTED)).toBe("started REQ-001 build: fx request run REQ-001");
    for (const reason of ["done", "paused", "stopped"] as const) {
      const unit = ended({ reason, exit: 0, output: { stdout: "out\n", stderr: "err\n" } });
      expect(endedLines(unit)).toEqual([`ended REQ-001 build: ${reason}`]);
    }
  });

  it("REQ-058/S-1/AC-1 gives the exit and the output of a blocked unit, without its trailing white space", () => {
    const unit = ended({ reason: "failed", exit: 2, output: { stdout: "one\ntwo \n\n", stderr: "  boom\n" } });
    expect(endedLines(unit)).toEqual(["ended REQ-001 build: blocked: failed, exit 2", "  stdout: one\ntwo", "  stderr:   boom"]);
  });

  it("REQ-058/S-1/AC-1 gives no output line for a blocked unit with no output or a blank one", () => {
    expect(endedLines(ended({ reason: "no-progress", exit: null }))).toEqual(["ended REQ-001 build: blocked: no-progress, exit -"]);
    expect(endedLines(ended({ reason: "cap", exit: 1, output: { stdout: "", stderr: " \n\t\n" } }))).toEqual([
      "ended REQ-001 build: blocked: cap, exit 1",
    ]);
  });
});

describe("resultProblemLine, summaryLines and earliestPause", () => {
  it("REQ-058/S-1/AC-2 gives a problem line with the place it has", () => {
    const problem = { code: "X", message: "m" };
    expect(resultProblemLine({ ...problem, path: "a.yaml", line: 3 })).toBe("a.yaml:3 X m");
    expect(resultProblemLine({ ...problem, path: "a.yaml" })).toBe("a.yaml X m");
    expect(resultProblemLine(problem)).toBe("X m");
  });

  it("REQ-058/S-1/AC-2 lists the requests that wait, when there are some, then the counts", () => {
    const waits = entry("REQ-003", { stage: null, reasons: [{ code: "after", detail: "REQ-002" }, { code: "held" }] });
    const idle = result({ started: [STARTED], ended: [ended({ reason: "done", exit: 0 })], plan: plan([STARTS, waits]) });
    expect(summaryLines(idle)).toEqual(["waiting:", "  2. REQ-003 - wait: after REQ-002, held", "schedule idle: 1 started, 1 ended"]);
    expect(summaryLines(result({ outcome: "refused" }))).toEqual(["schedule refused: 0 started, 0 ended"]);
    expect(summaryLines(result({ started: [STARTED], plan: plan([STARTS]) }))).toEqual(["schedule idle: 1 started, 0 ended"]);
  });

  it("REQ-058/S-1/AC-2 gives the earliest first pause as a time, or null", () => {
    const hidden: readonly PlanReason[] = [{ code: "held" }, { code: "paused", detail: "2026-12-23T01:00:00Z" }];
    const paused = waitingPlan(
      [{ code: "paused", detail: "2026-12-23T11:00:00Z" }],
      [{ code: "paused", detail: "2026-12-23T12:00:00+02:00" }],
      hidden,
      [{ code: "paused" }],
    );
    expect(earliestPause(paused)).toBe("2026-12-23T12:00:00+02:00");
    expect(earliestPause(waitingPlan(hidden, [{ code: "paused" }]))).toBeNull();
  });
});

describe("parseCommandEntry, latestAt and latestOfRequests", () => {
  const ENTRY = { pid: 1, startedAt: "2026-12-23T10:00:00Z", command: "story run", scheduled: false };

  it("REQ-058/S-1/AC-3 reads a command entry without its other keys and refuses any other text", () => {
    expect(parseCommandEntry(JSON.stringify({ ...ENTRY, extra: 1 }))).toStrictEqual(ENTRY);
    const refused = [
      "not json",
      "null",
      "[]",
      ...[0, -1, 1.5, "1"].map((pid) => JSON.stringify({ ...ENTRY, pid })),
      JSON.stringify({ pid: 1, command: "story run", scheduled: false }),
      JSON.stringify({ ...ENTRY, command: 1 }),
      JSON.stringify({ ...ENTRY, scheduled: "false" }),
    ];
    expect(refused.filter((text) => parseCommandEntry(text) !== undefined)).toEqual([]);
  });

  it("REQ-058/S-1/AC-3 gives the first of the latest times of a request and its stories", () => {
    const records = [
      { target: "REQ-010", at: "2026-12-23T10:00:00Z" },
      { target: "REQ-010/S-1", at: "2026-12-23T13:00:00+02:00" },
      { target: "REQ-010", at: "2026-12-23T11:00:00Z" },
      { target: "REQ-0101", at: "2026-12-23T23:00:00Z" },
      { target: "REQ-010/S-2", at: "not a date" },
    ];
    expect(latestAt(records, "REQ-010")).toBe("2026-12-23T13:00:00+02:00");
    expect(latestAt(records, "REQ-011")).toBeUndefined();
  });

  it("REQ-058/S-1/AC-3 keeps the last schedule record of each request, and none of a story", () => {
    const records = [
      { target: "REQ-001", step: "scheduled" },
      { target: "REQ-001", step: "schedule_ended" },
      { target: "REQ-001", step: "schedule_held" },
      { target: "REQ-002", step: "scheduled" },
      { target: "REQ-001/S-1", step: "scheduled" },
    ];
    expect([...latestOfRequests(records)]).toEqual([
      ["REQ-001", { target: "REQ-001", step: "schedule_ended" }],
      ["REQ-002", { target: "REQ-002", step: "scheduled" }],
    ]);
  });
});

describe("REQ-086/S-1 the line of a unit that waits for the turn of the machine", () => {
  const unit = { request: "REQ-010", stage: "acceptance" } as const;

  it("REQ-086/S-1/AC-1 names the unit and the last holder that its command printed", () => {
    expect(turnWaitLine(unit, "a\nwaiting for the machine turn: one\nwaiting for the machine turn: two\nb\n")).toBe("REQ-010 acceptance is waiting for the machine turn: two");
  });

  it("REQ-086/S-1/AC-1 is said once for each holder", () => {
    const [one, two] = ["waiting for the machine turn: one\n", "waiting for the machine turn: two\n"];
    const told = turnWaitLine(unit, one);
    expect(turnWaitLine(unit, one, told)).toBeUndefined();
    expect(turnWaitLine(unit, one + two, told)).toBe("REQ-010 acceptance is waiting for the machine turn: two");
    expect(turnWaitLine(unit, "", told)).toBeUndefined();
  });

  it("REQ-086/S-1/AC-1 is absent without such a whole line", () => {
    for (const errors of ["", "a\n", "x waiting for the machine turn: one\n", "waiting for the machine turn: on"]) expect(turnWaitLine(unit, errors), errors).toBeUndefined();
  });
});
