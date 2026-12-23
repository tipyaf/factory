import { describe, expect, it } from "vitest";
import { openDispute, planDispute } from "../../../src/story/dispute.ts";
import { redBaseline } from "../../../src/story/integrity.ts";
import type { StepRecord } from "../../../src/story/steps.ts";

const T = "REQ-010/S-1";
const OTHER = "REQ-010/S-2";
const AT = "2026-12-07T10:00:00.000Z";

function dispute(target: string, n: number): StepRecord {
  return {
    at: AT,
    level: "L1",
    target,
    step: "dispute",
    n,
    test: "packages/kernel/test/unit/story/retry.test.ts",
    title: "REQ-010/S-1/AC-2 halves",
    criterion: "REQ-010/S-1/AC-2",
    claim: "The AC expects the reason trimmed.",
    evidence: "expected 1 to be 2",
  };
}

function ruling(target: string, n: number, verdict: "accepted" | "rejected", fingerprints?: Record<string, string>): StepRecord {
  return {
    at: AT,
    level: "L1",
    target,
    step: "ruling",
    n,
    verdict,
    reason: "Decided from the AC.",
    ...(fingerprints === undefined ? {} : { fingerprints }),
  };
}

function red(target: string, fingerprints: Record<string, string>): StepRecord {
  return { at: AT, level: "L1", target, step: "red", fingerprints };
}

describe("REQ-009/S-2 dispute records and their limit", () => {
  it("REQ-009/S-2/AC-1 numbers the disputes of the target, ignoring other targets", () => {
    const other = dispute(OTHER, 1);
    expect(planDispute([other], T, 2)).toEqual({ action: "record", n: 1 });
    expect(planDispute([dispute(T, 1), other], T, 2)).toEqual({ action: "record", n: 2 });
  });

  it("REQ-009/S-2/AC-1 returns limit once the target holds max disputes", () => {
    const records = [dispute(T, 1), ruling(T, 1, "rejected"), dispute(T, 2), ruling(T, 2, "rejected"), dispute(OTHER, 1)];
    expect(planDispute(records, T, 2)).toEqual({ action: "limit" });
  });

  it("REQ-009/S-2/AC-2 returns the latest dispute while it has no ruling of the same n", () => {
    const second = dispute(T, 2);
    const records = [dispute(T, 1), ruling(T, 1, "rejected"), second, dispute(OTHER, 3)];
    expect(openDispute(records, T)).toEqual(second);
  });

  it("REQ-009/S-2/AC-2 returns none once the latest dispute has its ruling", () => {
    const records = [dispute(T, 1), ruling(T, 1, "rejected"), dispute(T, 2), ruling(T, 2, "accepted", { a: "1" })];
    expect(openDispute(records, T)).toBeUndefined();
    expect(openDispute([dispute(OTHER, 1)], T)).toBeUndefined();
  });

  it("REQ-009/S-2/AC-3 takes the accepted ruling's fingerprints; a later rejected ruling changes nothing", () => {
    const records = [
      red(T, { a: "A" }),
      ruling(T, 1, "accepted", { a: "B" }),
      ruling(OTHER, 1, "accepted", { a: "C" }),
      ruling(T, 2, "rejected"),
    ];
    expect(redBaseline(records, T)).toEqual({ kind: "files", fingerprints: { a: "B" } });
  });
});
