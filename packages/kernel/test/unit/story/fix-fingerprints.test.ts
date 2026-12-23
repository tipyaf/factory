import { describe, expect, it } from "vitest";
import { redBaseline } from "../../../src/story/integrity.ts";
import type { StepRecord } from "../../../src/story/steps.ts";

const T = "REQ-010/S-1";
const A = { "t/a.test.ts": "a" };
const B = { "t/a.test.ts": "b" };
const C = { "t/a.test.ts": "a", "t/fix.test.ts": "c" };

function step(target: string, kind: string, fingerprints?: Record<string, string>, extra: Record<string, unknown> = {}): StepRecord {
  return {
    at: "2026-12-07T10:00:00.000Z",
    level: "L0",
    target,
    step: kind,
    ...(fingerprints === undefined ? {} : { fingerprints }),
    ...extra,
  } as unknown as StepRecord;
}

describe("REQ-011/S-4 fingerprints after the fix round's red", () => {
  it("REQ-011/S-4/AC-2 a later review_red gives the fingerprints", () => {
    const records = [step(T, "red", A), step(T, "green"), step(T, "review"), step(T, "review_red", C)];
    expect(redBaseline(records, T)).toEqual({ kind: "files", fingerprints: C });
  });

  it("REQ-011/S-4/AC-2 a review_red of another target is ignored", () => {
    const records = [step(T, "red", A), step(T, "review_red", C), step("REQ-010/S-2", "review_red", B)];
    expect(redBaseline(records, T)).toEqual({ kind: "files", fingerprints: C });
  });

  it("REQ-011/S-4/AC-2 a rejected ruling after the review_red does not replace it", () => {
    const records = [step(T, "red", A), step(T, "review_red", C), step(T, "ruling", B, { verdict: "rejected" })];
    expect(redBaseline(records, T)).toEqual({ kind: "files", fingerprints: C });
  });
});
