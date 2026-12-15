import { describe, expect, it } from "vitest";
import { fixFindings, planFixRound } from "../../../src/story/fix.ts";
import { planRetry } from "../../../src/story/retry.ts";
import { currentReview, reviewClosed, type ClassifiedFinding } from "../../../src/story/review.ts";
import { nextAfterGreen } from "../../../src/story/run.ts";
import type { StepName, StepRecord } from "../../../src/story/steps.ts";

const T = "REQ-010/S-1";
const OTHER = "REQ-010/S-2";
const R1_AT = "2026-01-01T00:00:01Z";
const RED = `test(${T}): red`;
const GREEN = `feat(${T}): green`;
const REVIEW = `test(${T}): review`;
const SUBJECTS = [RED, GREEN, REVIEW];

function record(step: StepName, at: string, extra: Partial<StepRecord> = {}, target = T): StepRecord {
  return { at, level: "L1", target, step, ...extra };
}

function finding(title: string, cls: ClassifiedFinding["class"]): ClassifiedFinding {
  return { title, severity: "high", criterion: `${T}/AC-1`, proof: { command: "false", output: "it fails" }, class: cls };
}

const F1 = finding("F1", "fix");
const A1 = finding("A1", "advisory");
const F2 = finding("F2", "fix");

const BASE = [record("started", "2026-01-01T00:00:00Z"), record("red", "2026-01-01T00:00:00.100Z"), record("green", "2026-01-01T00:00:00.200Z")];
const R1 = record("review", R1_AT, { findings: [F1, A1] });
const SUPERSEDED = record("review_superseded", "2026-01-01T00:00:03Z", { source: "retry", reason: "the spec was amended", reviewAt: R1_AT });
const SUPERSEDED_OTHER = record("review_superseded", "2026-01-01T00:00:04Z", { source: "retry", reason: "the spec was amended", reviewAt: R1_AT }, OTHER);
const WITHDRAWN = [...BASE, R1, record("review_red", "2026-01-01T00:00:02Z"), SUPERSEDED, SUPERSEDED_OTHER];
const R2 = record("review", "2026-01-01T00:00:05Z", { findings: [F2] });

describe("REQ-036/S-1 the current review", () => {
  it("REQ-036/S-1/AC-1 a superseded review is no longer current", () => {
    expect(currentReview(WITHDRAWN, T)).toBeUndefined();
    expect(reviewClosed(WITHDRAWN, T)).toBe(false);
    expect(fixFindings(WITHDRAWN, T)).toEqual([]);
    expect(nextAfterGreen(WITHDRAWN, T)).toBe("review");
    expect(planFixRound(WITHDRAWN, T, SUBJECTS)).toBe("fresh");
  });

  it("REQ-036/S-1/AC-1 the next review is current, and a review_fixed closes it", () => {
    const reviewed = [...WITHDRAWN, R2];
    expect(currentReview(reviewed, T)).toEqual(R2);
    expect(fixFindings(reviewed, T)).toEqual([F2]);
    expect(reviewClosed(reviewed, T)).toBe(false);
    expect(nextAfterGreen(reviewed, T)).toBe("fix");
    expect(planFixRound(reviewed, T, SUBJECTS)).toBe("fresh");
    expect(planFixRound(reviewed, T, [...SUBJECTS, REVIEW])).toBe("reset");
    const fixed = [...reviewed, record("review_fixed", "2026-01-01T00:00:06Z")];
    expect(reviewClosed(fixed, T)).toBe(true);
    expect(fixFindings(fixed, T)).toEqual([]);
    expect(nextAfterGreen(fixed, T)).toBe("land");
  });

  it("REQ-036/S-1/AC-1 a target without a review has no current review, and no function changes its input", () => {
    expect(currentReview(WITHDRAWN, OTHER)).toBeUndefined();
    const records = [...WITHDRAWN, R2];
    const before = structuredClone(records);
    currentReview(records, T);
    reviewClosed(records, T);
    fixFindings(records, T);
    nextAfterGreen(records, T);
    planFixRound(records, T, SUBJECTS);
    expect(records).toEqual(before);
  });
});

describe("REQ-036/S-1 the readers without a superseded review", () => {
  const R1_FIX = record("review", R1_AT, { findings: [F1] });
  const reviewed = [...BASE, R1_FIX];

  it("REQ-036/S-1/AC-2 the latest review is current, open until a review_fixed, closed when advisory only", () => {
    expect(currentReview(reviewed, T)).toEqual(R1_FIX);
    expect(fixFindings(reviewed, T)).toEqual([F1]);
    expect(reviewClosed(reviewed, T)).toBe(false);
    expect(nextAfterGreen(reviewed, T)).toBe("fix");
    const fixed = [...reviewed, record("review_fixed", "2026-01-01T00:00:06Z")];
    expect(reviewClosed(fixed, T)).toBe(true);
    expect(nextAfterGreen(fixed, T)).toBe("land");
    expect(reviewClosed([...BASE, record("review", R1_AT, { findings: [A1] })], T)).toBe(true);
  });

  it("REQ-036/S-1/AC-2 the fix round resumes, starts fresh or resets as today", () => {
    const red = [...reviewed, record("review_red", "2026-01-01T00:00:02Z")];
    expect(planFixRound(red, T, SUBJECTS)).toBe("resume");
    expect(planFixRound(red, T, [RED, GREEN])).toBe("fresh");
    expect(planFixRound(reviewed, T, SUBJECTS)).toBe("reset");
  });

  it("REQ-036/S-1/AC-2 with no review, there is no current review and the next step is the review", () => {
    expect(currentReview(BASE, T)).toBeUndefined();
    expect(nextAfterGreen(BASE, T)).toBe("review");
    expect(planFixRound(BASE, T, [RED, GREEN])).toBe("fresh");
  });
});

describe("REQ-036/S-1 a spec retry supersedes the review", () => {
  const AT = "2026-01-01T00:00:09Z";
  const REASON = "  the spec was amended after the review  ";
  const PROBLEM = { path: "", line: 1, code: "GREEN_CHECK_FAILED", message: "npm run check failed" };
  const DEFECT = record("defect", "2026-01-01T00:00:02Z", { kind: "stuck", problems: [PROBLEM] });
  const STEPS = [...BASE, record("review", R1_AT, { findings: [F1] }), DEFECT];

  function input(steps: readonly StepRecord[], cause: string | undefined, reason = REASON) {
    const base = { steps, overrides: [], target: T, reason, by: "tester", level: "L1", at: AT };
    return cause === undefined ? base : { ...base, cause };
  }

  it("REQ-036/S-1/AC-3 a spec retry plans a review_superseded record after the override and the gate", () => {
    const plan = planRetry(input(STEPS, "spec"));
    const today = planRetry(input([...BASE, DEFECT], "spec"));
    expect(today.ok).toBe(true);
    expect("superseded" in today).toBe(false);
    expect(plan).toEqual({
      ...today,
      superseded: {
        at: AT,
        level: "L1",
        target: T,
        step: "review_superseded",
        source: "retry",
        reason: "the spec was amended after the review",
        reviewAt: R1_AT,
      },
    });
    expect(plan).toMatchObject({ ok: true, override: { cause: "spec", reason: "the spec was amended after the review", previous_result: "fail" } });
    expect(plan).toMatchObject({ gate: { result: "fail", problems: [PROBLEM], overridden: true } });
  });

  it("REQ-036/S-1/AC-3 another cause, or no cause, plans no review_superseded record", () => {
    for (const cause of ["code", "test", "environment", "kernel", undefined]) {
      const plan = planRetry(input(STEPS, cause));
      expect(plan.ok, String(cause)).toBe(true);
      expect("superseded" in plan, String(cause)).toBe(false);
    }
  });

  it("REQ-036/S-1/AC-3 no current review, or a refused plan, gives no review_superseded record", () => {
    const withdrawn = [...BASE, record("review", R1_AT, { findings: [F1] }), SUPERSEDED, DEFECT];
    for (const steps of [[...BASE, DEFECT], withdrawn]) {
      const plan = planRetry(input(steps, "spec"));
      expect(plan.ok).toBe(true);
      expect("superseded" in plan).toBe(false);
    }
    for (const plan of [planRetry(input(STEPS, "spec", "abc")), planRetry(input([...BASE, record("review", R1_AT, { findings: [F1] })], "spec"))]) {
      expect(plan.ok).toBe(false);
      expect("superseded" in plan).toBe(false);
    }
  });
});
