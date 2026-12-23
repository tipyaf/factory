import { describe, expect, it } from "vitest";
import type { Standing } from "../../../src/story/schedule.ts";
import { distinctProblems, planLines, problemLine, requestIds, standingLines } from "../../../src/story/schedule-format.ts";
import type { SchedulePlan } from "../../../src/story/schedule-plan.ts";

function standing(fields: Partial<Standing>): Standing {
  return {
    request: "REQ-001",
    states: { design: "skipped", breakdown: "done", architecture: "done", specs: "done", build: "open", acceptance: "open", pr: "open" },
    reasons: {},
    current: "build",
    unit: null,
    wait: null,
    ...fields,
  };
}

const EMPTY_PLAN: SchedulePlan = { entries: [], start: [], deviations: [], delivered: [], ignored: [] };

describe("standingLines and planLines", () => {
  it("REQ-058/S-1/AC-4 gives what a request does next, then the state of its stages", () => {
    const unit = { request: "REQ-001", stage: "build", argv: ["request", "run", "REQ-001"], exclusive: false } as const;
    const cases: readonly (readonly [Partial<Standing>, string])[] = [
      [{ unit, wait: { kind: "merge" } }, "fx request run REQ-001"],
      [{ wait: { kind: "human", what: "design validation" } }, "waiting for the person: design validation"],
      [{ wait: { kind: "failed", stage: "build", target: "REQ-001/S-2" } }, "waiting: REQ-001/S-2 gate failed"],
      [{ wait: { kind: "merge" } }, "waiting for the merge"],
      [{}, "waiting"],
    ];
    for (const [fields, what] of cases) {
      expect(standingLines(standing(fields))).toEqual([
        `REQ-001: build open -> ${what}`,
        "  stages: design=skipped breakdown=done architecture=done specs=done build=open acceptance=open pr=open",
      ]);
    }
  });

  it("REQ-058/S-1/AC-4 gives one line for a request whose stages are all done", () => {
    expect(standingLines(standing({ current: null }))).toEqual(["REQ-001: all stages done -> waiting for the merge"]);
  });

  it("REQ-058/S-1/AC-4 ranks the requests to do, then lists the others, and gives no line for an empty plan", () => {
    const plan: SchedulePlan = {
      entries: [
        { request: "REQ-001", stage: null, decision: "delivered", reasons: [], groups: [] },
        { request: "REQ-002", stage: "build", decision: "start", reasons: [], groups: [] },
        { request: "REQ-003", stage: null, decision: "wait", reasons: [{ code: "after", detail: "REQ-002" }, { code: "held" }], groups: [] },
        { request: "REQ-004", stage: null, decision: "ignored", reasons: [], groups: [] },
      ],
      start: [{ request: "REQ-002", stage: "build", argv: ["request", "run", "REQ-002"], exclusive: false }],
      deviations: [{ request: "REQ-003", reason: "after REQ-002", ahead: "REQ-002" }],
      delivered: ["REQ-001", "REQ-005"],
      ignored: ["REQ-004", "REQ-006"],
    };
    expect(planLines(plan)).toEqual([
      "1. REQ-002 build start -> fx request run REQ-002",
      "2. REQ-003 - wait: after REQ-002, held",
      "deviations:",
      "  REQ-003 waits (after REQ-002), REQ-002 starts first",
      "delivered: REQ-001, REQ-005",
      "ignored (no records): REQ-004, REQ-006",
    ]);
    expect(planLines(EMPTY_PLAN)).toEqual([]);
  });
});

describe("distinctProblems, problemLine and requestIds", () => {
  it("REQ-058/S-1/AC-5 keeps the first problem of each path, line and code, and prints its place", () => {
    const first = { path: "p", line: 1, code: "C", message: "m1" };
    const others = [
      { path: "q", line: 1, code: "C", message: "m1" },
      { path: "p", line: 2, code: "C", message: "m1" },
      { path: "p", line: 1, code: "D", message: "m1" },
    ];
    expect(distinctProblems([first, { ...first, message: "m2" }, ...others])).toEqual([first, ...others]);
    expect(problemLine(first)).toBe("p:1 C m1");
  });

  it("REQ-058/S-1/AC-5 gives the request IDs in numeric order and refuses every other name", () => {
    const names = ["REQ-1000", "REQ-999", "REQ-01", "REQ-002", "xREQ-003", "REQ-004-old", "notes"];
    expect(requestIds(names)).toEqual(["REQ-002", "REQ-999", "REQ-1000"]);
  });
});
