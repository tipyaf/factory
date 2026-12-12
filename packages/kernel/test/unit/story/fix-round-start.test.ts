import { describe, expect, it } from "vitest";
import { planFixRound } from "../../../src/story/fix.ts";
import type { StepRecord } from "../../../src/story/steps.ts";

const T = "REQ-010/S-1";
const RED = `test(${T}): red`;
const GREEN = `feat(${T}): green`;
const REVIEW = `test(${T}): review`;

function step(name: StepRecord["step"], target = T): StepRecord {
  return { at: "2026-12-09T00:00:00.000Z", level: "L1", target, step: name };
}

describe("fix round start", () => {
  it("REQ-017/S-3/AC-1 resumes when the review red is recorded after the latest review and its commit is on the branch", () => {
    expect(planFixRound([step("review"), step("review_red"), step("defect")], T, [RED, GREEN, REVIEW])).toBe("resume");
    expect(planFixRound([step("review"), step("review_red")], T, [RED, GREEN, REVIEW, `feat(${T}): review fix`])).toBe("resume");
  });

  it("REQ-017/S-3/AC-2 starts fresh without a review, without the review commit, or with a review red of an earlier review", () => {
    expect(planFixRound([], T, [RED, GREEN])).toBe("fresh");
    expect(planFixRound([step("review"), step("review_red")], T, [RED, GREEN])).toBe("fresh");
    expect(planFixRound([step("review_red"), step("review")], T, [RED, GREEN])).toBe("fresh");
    expect(planFixRound([step("review"), step("review_red", "REQ-010/S-2")], T, [RED, GREEN, REVIEW])).toBe("reset");
    expect(planFixRound([step("review_red")], T, [RED, GREEN, REVIEW])).toBe("fresh");
    expect(planFixRound([step("review_red"), step("review")], T, [RED, GREEN, REVIEW])).toBe("reset");
  });

  it("REQ-017/S-3/AC-2 takes back an unrecorded review commit only when it is the branch's last commit", () => {
    expect(planFixRound([step("review"), step("discard")], T, [RED, GREEN, REVIEW])).toBe("reset");
    expect(planFixRound([step("review")], T, [RED, REVIEW, GREEN])).toBe("fresh");
  });
});
