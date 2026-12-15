import { describe, expect, it } from "vitest";
import { checkCommitOrder, supersededRounds, type StoryCommit } from "../../../src/story/land.ts";
import type { StepName, StepRecord } from "../../../src/story/steps.ts";

const T = "REQ-010/S-1";
const TEST_DIR = "packages/kernel/test";
const RED: StoryCommit = { sha: "aaaaaaa1111", subject: `test(${T}): red`, files: [`${TEST_DIR}/unit/math.test.ts`] };
const GREEN: StoryCommit = { sha: "bbbbbbb2222", subject: `feat(${T}): green`, files: ["packages/kernel/src/math.ts"] };
const REVIEW_1: StoryCommit = { sha: "ccccccc3333", subject: `test(${T}): review`, files: [`${TEST_DIR}/unit/math-review-1.test.ts`] };
const DISPUTE: StoryCommit = { sha: "ddddddd4444", subject: `test(${T}): dispute 1`, files: [`${TEST_DIR}/unit/math-review-1.test.ts`] };
const REVIEW_2: StoryCommit = { sha: "eeeeeee5555", subject: `test(${T}): review`, files: [`${TEST_DIR}/unit/math-review-2.test.ts`] };
const FIX: StoryCommit = { sha: "fffffff6666", subject: `feat(${T}): review fix`, files: ["packages/kernel/src/math.ts"] };
const COMMITS = [RED, GREEN, REVIEW_1, DISPUTE, REVIEW_2, FIX];

function expectSecondReview(commits: readonly StoryCommit[], rounds: number | undefined, sha: string): void {
  const input = rounds === undefined ? { target: T, testDir: TEST_DIR, commits } : { target: T, testDir: TEST_DIR, commits, supersededRounds: rounds };
  const problems = checkCommitOrder(input);
  expect(problems.map((item) => item.code)).toEqual(["COMMIT_ORDER"]);
  const message = problems[0]?.message ?? "";
  expect(message).toContain(sha.slice(0, 7));
  expect(message).toContain("is a second review commit");
}

function record(step: StepName, second: number, extra: Partial<StepRecord> = {}): StepRecord {
  return { at: `2026-01-01T00:00:${String(second).padStart(2, "0")}Z`, level: "L1", target: T, step, ...extra };
}

describe("REQ-040/S-3 commit order with the review commits of superseded rounds", () => {
  it("REQ-040/S-3/AC-1 the review commit of a superseded round is not a second review commit", () => {
    expect(checkCommitOrder({ target: T, testDir: TEST_DIR, commits: COMMITS, supersededRounds: 1 })).toEqual([]);
    expectSecondReview(COMMITS, 0, REVIEW_2.sha);
    expectSecondReview(COMMITS, undefined, REVIEW_2.sha);
  });

  it("REQ-040/S-3/AC-1 a review commit beyond the superseded rounds and the current one is refused", () => {
    const third: StoryCommit = { sha: "1234567abcd", subject: `test(${T}): review`, files: [`${TEST_DIR}/unit/math-review-3.test.ts`] };
    expectSecondReview([...COMMITS, third], 1, third.sha);
  });

  it("REQ-040/S-3/AC-1 supersededRounds counts the review_red records of the attempt before its latest review_superseded", () => {
    const review1At = "2026-01-01T00:00:04Z";
    const steps = [
      record("started", 1),
      record("red", 2),
      record("green", 3),
      record("review", 4),
      record("review_red", 5),
      record("review_superseded", 6, { source: "retry", reason: "the spec was amended", reviewAt: review1At }),
      record("review", 7),
      record("review_red", 8),
      record("review_fixed", 9),
    ];
    expect(supersededRounds(steps, T)).toBe(1);
    expect(supersededRounds(steps.filter((item) => item.step !== "review_superseded"), T)).toBe(0);
    const olderAttempt = [
      record("review", 1),
      record("review_red", 2),
      record("review_superseded", 3, { source: "retry", reason: "the spec was amended", reviewAt: "2026-01-01T00:00:01Z" }),
      record("started", 4),
      record("red", 5),
      record("green", 6),
    ];
    expect(supersededRounds(olderAttempt, T)).toBe(0);
  });
});
