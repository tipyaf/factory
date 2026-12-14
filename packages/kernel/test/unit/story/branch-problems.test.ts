import { describe, expect, it } from "vitest";
import { branchProblems, roundCommitProblems } from "../../../src/story/land.ts";
import type { StepRecord } from "../../../src/story/steps.ts";

const BRANCH = "refs/heads/fx/REQ-010/S-1";

function messages(problems: readonly { code: string; message: string }[]): string[] {
  expect(problems.map((problem) => problem.code)).toEqual(["STORY_BRANCH_MOVED"]);
  return problems.map((problem) => problem.message);
}

describe("REQ-029/S-3 story branch check", () => {
  it("REQ-029/S-3/AC-1 lets a HEAD on the story branch that holds its commits through", () => {
    expect(branchProblems({ branch: BRANCH, headRef: BRANCH, ancestor: true })).toEqual([]);
    expect(branchProblems({ branch: BRANCH, headRef: BRANCH })).toEqual([]);
  });

  it("REQ-029/S-3/AC-1 names a detached HEAD, another branch and lost commits", () => {
    const [detached] = messages(branchProblems({ branch: BRANCH, headRef: undefined, ancestor: true }));
    expect(detached).toMatch(/detached/);
    expect(detached).toContain("fx/REQ-010/S-1");
    const [other] = messages(branchProblems({ branch: BRANCH, headRef: "refs/heads/evil", ancestor: true }));
    expect(other).toContain("refs/heads/evil");
    expect(other).toContain("fx/REQ-010/S-1");
    const [lost] = messages(branchProblems({ branch: BRANCH, headRef: BRANCH, ancestor: false }));
    expect(lost).toMatch(/no longer holds/);
    expect(lost).toContain("fx/REQ-010/S-1");
  });

  it("REQ-029/S-3/AC-5 names the story branch fx/REQ-010/S-1 when the round's commit is missing", () => {
    const at = "2026-01-01T00:00:00.000Z";
    const steps: StepRecord[] = [
      { at, level: "L0", target: "REQ-010/S-1", step: "review" },
      { at, level: "L0", target: "REQ-010/S-1", step: "review_red" },
    ];
    const [missing] = messages(roundCommitProblems(steps, "REQ-010/S-1", []));
    expect(missing).toContain("test(REQ-010/S-1): review");
    expect(missing).toContain("fx/REQ-010/S-1");
  });
});
