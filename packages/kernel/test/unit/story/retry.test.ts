import { describe, expect, it } from "vitest";
import type { OverrideRecord } from "../../../src/state/records.ts";
import { planRetry } from "../../../src/story/retry.ts";
import type { StepRecord } from "../../../src/story/steps.ts";

const T = "REQ-010/S-1";
const AT = "2026-12-07T12:00:00.000Z";
const PROBLEM = { path: "", line: 1, code: "GREEN_CHECK_FAILED", message: "npm run check failed" };

function defect(at: string): StepRecord {
  return { at, level: "L1", target: T, step: "defect", kind: "stuck", problems: [PROBLEM] };
}

function input(steps: readonly StepRecord[], overrides: readonly OverrideRecord[], reason: string) {
  return { steps, overrides, target: T, reason, by: "Ada", level: "L1", at: AT };
}

describe("REQ-006/S-2 retry plan", () => {
  it("REQ-006/S-2/AC-1 plans an override and a gate record", () => {
    const plan = planRetry(input([defect("2026-12-07T10:00:00.000Z")], [], "  playbook fixed, try again  "));
    expect(plan).toEqual({
      ok: true,
      override: { at: AT, level: "L1", stage: "build", target: T, by: "Ada", reason: "playbook fixed, try again", previous_result: "fail" },
      gate: { at: AT, level: "L1", stage: "build", target: T, result: "fail", problems: [PROBLEM], fingerprints: {}, overridden: true },
    });
  });

  it("REQ-006/S-2/AC-2 refuses without an open defect or a reason", () => {
    const cleared: OverrideRecord = { at: "2026-12-07T11:00:00.000Z", level: "L1", stage: "build", target: T, by: "Ada", reason: "fixed the playbook", previous_result: "fail" };
    const plan = planRetry(input([defect("2026-12-07T10:00:00.000Z")], [cleared], "too short"));
    expect(plan.ok).toBe(false);
    expect("override" in plan || "gate" in plan).toBe(false);
    const codes = (plan as { problems: readonly { code: string }[] }).problems.map((item) => item.code).sort();
    expect(codes).toEqual(["OVERRIDE_REASON", "RETRY_NOTHING"]);
  });
});

describe("REQ-016/S-4 retry plan with a cause", () => {
  it("REQ-016/S-4/AC-1 records a known cause", () => {
    const withCause = { ...input([defect("2026-12-07T10:00:00.000Z")], [], "fixed by hotfix PR"), cause: "kernel" };
    const plan = planRetry(withCause);
    expect(plan).toMatchObject({ ok: true, override: { cause: "kernel", reason: "fixed by hotfix PR" } });
  });

  it("REQ-016/S-4/AC-1 refuses an unknown cause", () => {
    const withCause = { ...input([defect("2026-12-07T10:00:00.000Z")], [], "fixed by hotfix PR"), cause: "luck" };
    const plan = planRetry(withCause);
    expect(plan.ok).toBe(false);
    expect("override" in plan).toBe(false);
    const problems = (plan as unknown as { problems: readonly { code: string; message: string }[] }).problems;
    expect(problems.map((item) => item.code)).toEqual(["OVERRIDE_CAUSE"]);
    for (const value of ["code", "test", "spec", "environment", "kernel"]) expect(problems[0]?.message).toContain(value);
  });
});

describe("REQ-041/S-2 retry plan that withdraws the review", () => {
  const REVIEW_AT = "2026-12-07T09:00:00.000Z";
  const REASON = "the reviewer proof cannot be replayed";
  const base: StepRecord[] = [
    { at: "2026-12-07T08:00:00.000Z", level: "L1", target: T, step: "started" },
    { at: "2026-12-07T08:10:00.000Z", level: "L1", target: T, step: "red" },
    { at: "2026-12-07T08:20:00.000Z", level: "L1", target: T, step: "green" },
  ];
  const reviewed: StepRecord[] = [
    ...base,
    { at: REVIEW_AT, level: "L1", target: T, step: "review", findings: [] },
    { at: "2026-12-07T09:30:00.000Z", level: "L1", target: T, step: "review_red" },
    defect("2026-12-07T10:00:00.000Z"),
  ];

  it("REQ-041/S-2/AC-1 with newReview the cause test supersedes the current review, without it nothing", () => {
    const plan = planRetry({ ...input(reviewed, [], REASON), cause: "test", newReview: true });
    expect(plan.ok).toBe(true);
    const superseded = (plan as { superseded?: StepRecord }).superseded;
    expect(superseded).toMatchObject({ target: T, step: "review_superseded", source: "retry", reason: REASON, reviewAt: REVIEW_AT });
    const plain = planRetry({ ...input(reviewed, [], REASON), cause: "test" });
    expect(plain.ok).toBe(true);
    expect(JSON.stringify(plain)).not.toContain("review_superseded");
  });

  it("REQ-041/S-2/AC-1 with newReview and no review, it is refused RETRY_NO_REVIEW", () => {
    const plan = planRetry({ ...input([...base, defect("2026-12-07T10:00:00.000Z")], [], REASON), cause: "test", newReview: true });
    expect(plan.ok).toBe(false);
    expect("override" in plan).toBe(false);
    const problems = (plan as unknown as { problems: readonly { code: string }[] }).problems;
    expect(problems.map((item) => item.code)).toEqual(["RETRY_NO_REVIEW"]);
  });
});
