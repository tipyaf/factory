import { describe, expect, it } from "vitest";
import { reviewClosed } from "../../../src/story/review.ts";
import type { StepRecord } from "../../../src/story/steps.ts";

const T = "REQ-010/S-1";

function finding(kind: string): Record<string, unknown> {
  return {
    title: "Double is wrong",
    severity: "high",
    criterion: `${T}/AC-1`,
    proof: { command: "false", output: "it fails" },
    class: kind,
  };
}

function step(kind: string, at: string, extra: Record<string, unknown> = {}): StepRecord {
  return { at, level: "L0", target: T, step: kind, ...extra } as unknown as StepRecord;
}

const BASE = [step("red", "2026-12-07T10:00:00.000Z"), step("green", "2026-12-07T10:10:00.000Z")];
const REVIEW_FIX = step("review", "2026-12-07T10:20:00.000Z", { findings: [finding("fix")] });

describe("REQ-011/S-5 when the review is closed", () => {
  it("REQ-011/S-5/AC-2 a fix finding keeps the review open until a later review_fixed", () => {
    expect(reviewClosed([...BASE, REVIEW_FIX], T)).toBe(false);
    expect(reviewClosed([...BASE, REVIEW_FIX, step("review_red", "2026-12-07T10:30:00.000Z"), step("review_fixed", "2026-12-07T10:40:00.000Z")], T)).toBe(true);
  });

  it("REQ-011/S-5/AC-2 a review of advisory findings only is closed", () => {
    expect(reviewClosed([...BASE, step("review", "2026-12-07T10:20:00.000Z", { findings: [finding("advisory"), finding("advisory")] })], T)).toBe(true);
  });

  it("REQ-011/S-5/AC-2 no review, or a review_fixed of another target, is not closed", () => {
    expect(reviewClosed(BASE, T)).toBe(false);
    const other = { ...step("review_fixed", "2026-12-07T10:40:00.000Z"), target: "REQ-010/S-2" } as StepRecord;
    expect(reviewClosed([...BASE, REVIEW_FIX, other], T)).toBe(false);
  });
});
