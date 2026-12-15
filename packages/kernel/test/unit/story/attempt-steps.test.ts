import { describe, expect, it } from "vitest";
import { fixFindings, planFixRound } from "../../../src/story/fix.ts";
import { roundCommitProblems } from "../../../src/story/land.ts";
import { attemptSteps, currentReview, reviewClosed, type ClassifiedFinding } from "../../../src/story/review.ts";
import { nextAfterGreen } from "../../../src/story/run.ts";
import type { StepName, StepRecord } from "../../../src/story/steps.ts";

const T = "REQ-010/S-1";
const OTHER = "REQ-010/S-2";
const SUBJECTS = [`test(${T}): red`, `feat(${T}): green`];

function record(step: StepName, at: string, extra: Partial<StepRecord> = {}, target = T): StepRecord {
  return { at, level: "L1", target, step, ...extra };
}

function finding(title: string): ClassifiedFinding {
  return { title, severity: "high", criterion: `${T}/AC-1`, proof: { command: "false", output: "it fails" }, class: "fix" };
}

const R1 = record("review", "2026-01-01T00:00:04Z", { findings: [finding("F1")] });
const R2 = record("review", "2026-01-01T00:00:12Z", { findings: [] }, OTHER);
const R3 = record("review", "2026-01-01T00:00:13Z", { findings: [finding("F3")] });
const RESTART = [record("started", "2026-01-01T00:00:07Z"), record("red", "2026-01-01T00:00:08Z"), record("green", "2026-01-01T00:00:09Z")];
const STEPS = [
  record("started", "2026-01-01T00:00:01Z"),
  record("red", "2026-01-01T00:00:02Z"),
  record("green", "2026-01-01T00:00:03Z"),
  R1,
  record("review_red", "2026-01-01T00:00:05Z"),
  record("review_fixed", "2026-01-01T00:00:06Z"),
  ...RESTART,
  record("started", "2026-01-01T00:00:11Z", {}, OTHER),
  R2,
];

describe("REQ-039/S-1 the readers see only the current attempt", () => {
  it("REQ-039/S-1/AC-1 a restarted story has no current review, no closed round and no round commit to hold", () => {
    const before = structuredClone(STEPS);
    expect(attemptSteps(STEPS, T)).toEqual(RESTART);
    expect(STEPS).toEqual(before);
    expect(currentReview(STEPS, T)).toBeUndefined();
    expect(reviewClosed(STEPS, T)).toBe(false);
    expect(nextAfterGreen(STEPS, T)).toBe("review");
    expect(fixFindings(STEPS, T)).toEqual([]);
    expect(planFixRound(STEPS, T, SUBJECTS)).toBe("fresh");
    expect(roundCommitProblems(STEPS, T, SUBJECTS)).toEqual([]);
    expect(currentReview(STEPS, OTHER)).toEqual(R2);
    expect(reviewClosed(STEPS, OTHER)).toBe(true);
  });

  it("REQ-039/S-1/AC-1 a review of the new attempt is current, and its round commit is required", () => {
    const reviewed = [...STEPS, R3];
    expect(attemptSteps(reviewed, T)).toEqual([...RESTART, R3]);
    expect(currentReview(reviewed, T)).toEqual(R3);
    expect(reviewClosed(reviewed, T)).toBe(false);
    expect(nextAfterGreen(reviewed, T)).toBe("fix");
    const red = [...reviewed, record("review_red", "2026-01-01T00:00:14Z")];
    const problems = roundCommitProblems(red, T, SUBJECTS);
    expect(problems.map((problem) => problem.code)).toEqual(["STORY_BRANCH_MOVED"]);
  });

  it("REQ-039/S-1/AC-1 records without started keep all their records, and a restarted record before the latest started hides the review", () => {
    const R1_PLAIN = record("review", "2026-01-01T00:00:03Z", { findings: [finding("F1")] });
    const plain = [record("red", "2026-01-01T00:00:01Z"), record("green", "2026-01-01T00:00:02Z"), R1_PLAIN, record("review_fixed", "2026-01-01T00:00:04Z")];
    expect(attemptSteps(plain, T)).toEqual(plain);
    expect(currentReview(plain, T)).toEqual(R1_PLAIN);
    expect(reviewClosed(plain, T)).toBe(true);
    const restarted = { ...record("started", "2026-01-01T00:00:03Z"), step: "restarted" } as unknown as StepRecord;
    const withRestarted = [record("started", "2026-01-01T00:00:01Z"), record("review", "2026-01-01T00:00:02Z", { findings: [finding("F1")] }), restarted, record("started", "2026-01-01T00:00:04Z")];
    expect(currentReview(withRestarted, T)).toBeUndefined();
  });
});
