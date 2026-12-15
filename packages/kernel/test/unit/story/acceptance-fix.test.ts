import { describe, expect, it } from "vitest";
import { acceptanceFixPlan } from "../../../src/story/acceptance-fix.ts";

const AT = "2026-12-07T10:00:00.000Z";
const TIP = "0123456789abcdef0123456789abcdef01234567";
const OLD = "fedcba9876543210fedcba9876543210fedcba98";

/** The fields of the step records these tests use, so that the fixtures stay typed. */
interface Fixture {
  at: string;
  level: string;
  target: string;
  step: "landed" | "request_checked" | "acceptance_fix";
  head?: string;
  result?: "pass" | "fail";
  attributed?: Record<string, string[]>;
  unattributed?: string[];
  checks?: { name: string; ok: boolean }[];
}

interface PlanProblem {
  readonly code: string;
  readonly message: string;
}

const LANDED: Fixture[] = [
  { at: AT, level: "L0", target: "REQ-010/S-1", step: "landed" },
  { at: AT, level: "L0", target: "REQ-010/S-2", step: "landed" },
];

function checked(head: string, result: "pass" | "fail", extra: Partial<Fixture> = {}): Fixture {
  return { at: AT, level: "L0", target: "REQ-010", step: "request_checked", head, result, checks: [{ name: "unit tests", ok: result === "pass" }], ...extra };
}

function fixed(target: string, result: "pass" | "fail"): Fixture {
  return { at: AT, level: "L0", target, step: "acceptance_fix", result, head: TIP };
}

/** The targets of a list of rounds or used rounds, whether each is a target or an object holding one. */
function targets(list: readonly unknown[]): unknown[] {
  return list.map((entry: unknown) => (typeof entry === "string" ? entry : (entry as { target?: unknown }).target));
}

function codes(problems: readonly PlanProblem[]): string[] {
  return problems.map((problem: PlanProblem) => problem.code);
}

describe("REQ-027/S-5 the plan of an acceptance fix", () => {
  it("REQ-027/S-5/AC-1 no failed check at the tip gives REQUEST_NOT_FAILED and no round", () => {
    const message = "REQ-010 has no failed request check at the tip 0123456 of its integration branch; run fx request check REQ-010";
    const cases: Fixture[][] = [
      LANDED,
      [...LANDED, checked(TIP, "pass")],
      [...LANDED, checked(OLD, "fail", { attributed: { "REQ-010/S-1": ["REQ-010/S-1/AC-1 doubles"] }, unattributed: [] })],
    ];
    for (const steps of cases) {
      const plan = acceptanceFixPlan({ request: "REQ-010", head: TIP, steps });
      expect(codes(plan.problems)).toEqual(["REQUEST_NOT_FAILED"]);
      const problems: readonly PlanProblem[] = plan.problems;
      expect(problems[0]?.message).toBe(message);
      expect(plan.rounds).toEqual([]);
    }
  });

  it("REQ-027/S-5/AC-1 a failed check at the tip naming no story gives FIX_NOT_ATTRIBUTED and no round", () => {
    const failed = checked(TIP, "fail", { unattributed: ["square helper agrees"], checks: [{ name: "unit tests", ok: true }, { name: "coverage", ok: false }] });
    const plan = acceptanceFixPlan({ request: "REQ-010", head: TIP, steps: [...LANDED, failed] });
    expect(codes(plan.problems)).toEqual(["FIX_NOT_ATTRIBUTED"]);
    const problems: readonly PlanProblem[] = plan.problems;
    expect(problems[0]?.message).toBe("the failed check of REQ-010 names no story to fix (1 unattributed failing tests, failed checks: coverage); the human decides");
    expect(plan.rounds).toEqual([]);
  });

  it("REQ-027/S-5/AC-1 only the latest check counts: a failed check followed by a passing one at the tip gives no round", () => {
    const failed = checked(TIP, "fail", { attributed: { "REQ-010/S-1": ["REQ-010/S-1/AC-1 doubles"] }, unattributed: [] });
    const plan = acceptanceFixPlan({ request: "REQ-010", head: TIP, steps: [...LANDED, failed, checked(TIP, "pass")] });
    expect(codes(plan.problems)).toEqual(["REQUEST_NOT_FAILED"]);
    expect(plan.rounds).toEqual([]);
  });
});

describe("REQ-027/S-5 the rounds of an acceptance fix", () => {
  const failed = checked(TIP, "fail", {
    attributed: {
      "REQ-010/S-2": ["REQ-010/S-2/AC-1 squares"],
      "REQ-010/S-10": ["REQ-010/S-10/AC-1 tens"],
      "REQ-010/S-1": ["REQ-010/S-1/AC-1 doubles"],
    },
    unattributed: [],
  });

  it("REQ-027/S-5/AC-2 rounds come in story number order and a story whose round failed is used", () => {
    const plan = acceptanceFixPlan({ request: "REQ-010", head: TIP, steps: [...LANDED, failed, fixed("REQ-010/S-10", "fail")] });
    expect(targets(plan.rounds)).toEqual(["REQ-010/S-1", "REQ-010/S-2"]);
    expect(targets(plan.used)).toEqual(["REQ-010/S-10"]);
    expect(plan.problems).toEqual([]);
  });

  it("REQ-027/S-5/AC-2 every attributed story used, whatever its round's result, gives FIX_ROUND_USED naming them", () => {
    const steps = [...LANDED, failed, fixed("REQ-010/S-10", "fail"), fixed("REQ-010/S-1", "pass"), fixed("REQ-010/S-2", "fail")];
    const plan = acceptanceFixPlan({ request: "REQ-010", head: TIP, steps });
    expect(plan.rounds).toEqual([]);
    expect(codes(plan.problems)).toEqual(["FIX_ROUND_USED"]);
    const problems: readonly PlanProblem[] = plan.problems;
    const message = problems[0]?.message ?? "";
    for (const target of ["REQ-010/S-1", "REQ-010/S-2", "REQ-010/S-10"]) expect(message).toMatch(new RegExp(`${target}(?!\\d)`));
  });
});

describe("REQ-034/S-4 the plan reads a failed check below the tip's state-only commits", () => {
  const H1 = "1111111111aaaaaaaaaa1111111111aaaaaaaaaa";
  const H2 = "2222222222bbbbbbbbbb2222222222bbbbbbbbbb";
  const attributed = { attributed: { "REQ-010/S-1": ["REQ-010/S-1/AC-1 doubles"] }, unattributed: [] };
  const message = "REQ-010 has no failed request check at the tip 2222222 of its integration branch; run fx request check REQ-010";

  it("REQ-034/S-4/AC-1 a failed check at a head that same accepts gives the round; no same, a same refusing it, a pass or no head give REQUEST_NOT_FAILED", () => {
    const below = acceptanceFixPlan({ request: "REQ-010", head: H2, steps: [...LANDED, checked(H1, "fail", attributed)], same: (recorded: string) => recorded === H1 || recorded === H2 });
    expect(below.problems).toEqual([]);
    expect(targets(below.rounds)).toEqual(["REQ-010/S-1"]);
    const atTip = acceptanceFixPlan({ request: "REQ-010", head: H2, steps: [...LANDED, checked(H2, "fail", attributed)] });
    expect(atTip.problems).toEqual([]);
    expect(targets(atTip.rounds)).toEqual(["REQ-010/S-1"]);
    const headless: Fixture = { at: AT, level: "L0", target: "REQ-010", step: "request_checked", result: "fail", checks: [{ name: "unit tests", ok: false }], ...attributed };
    const cases: { steps: Fixture[]; same?: (recorded: string) => boolean }[] = [
      { steps: [...LANDED, checked(H1, "fail", attributed)] },
      { steps: [...LANDED, checked(H1, "fail", attributed)], same: (recorded: string) => recorded === H2 },
      { steps: [...LANDED, checked(H1, "pass")], same: (recorded: string) => recorded === H1 },
      { steps: [...LANDED, headless], same: () => true },
    ];
    for (const { steps, same } of cases) {
      const plan = acceptanceFixPlan(same === undefined ? { request: "REQ-010", head: H2, steps } : { request: "REQ-010", head: H2, steps, same });
      expect(codes(plan.problems)).toEqual(["REQUEST_NOT_FAILED"]);
      const problems: readonly PlanProblem[] = plan.problems;
      expect(problems[0]?.message).toBe(message);
      expect(plan.rounds).toEqual([]);
    }
  });
});
