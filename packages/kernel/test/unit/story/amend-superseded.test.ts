import { describe, expect, it } from "vitest";
import { supersededReviews } from "../../../src/story/amend.ts";
import type { StepName, StepRecord } from "../../../src/story/steps.ts";

const AT = "2026-01-01T00:00:09Z";
const R1_AT = "2026-01-01T00:00:01Z";
const R5_AT = "2026-01-01T00:00:05Z";
const REASON = " AC-1 gains case f ";

function record(target: string, step: StepName, at: string, extra: Partial<StepRecord> = {}): StepRecord {
  return { at, level: "L1", target, step, ...extra };
}

const STEPS: StepRecord[] = [
  record("REQ-010/S-1", "review", R1_AT, { findings: [] }),
  record("REQ-010/S-2", "review", "2026-01-01T00:00:02Z", { findings: [] }),
  record("REQ-010/S-2", "review_superseded", "2026-01-01T00:00:03Z", { source: "retry", reason: "the spec was amended", reviewAt: "2026-01-01T00:00:02Z" }),
  record("REQ-010/S-3", "review", "2026-01-01T00:00:03Z", { findings: [] }),
  record("REQ-010/S-3", "landed", "2026-01-01T00:00:04Z"),
  record("REQ-010/S-5", "review", R5_AT, { findings: [] }),
];

function superseded(target: string, reviewAt: string) {
  return { at: AT, level: "L1", target, step: "review_superseded", source: "amend", reason: "AC-1 gains case f", reviewAt };
}

describe("REQ-036/S-2 the reviews an amendment supersedes", () => {
  it("REQ-036/S-2/AC-1 supersedes only the current reviews of the targets that have not landed", () => {
    const before = structuredClone(STEPS);
    const targets = ["REQ-010/S-1", "REQ-010/S-2", "REQ-010/S-3", "REQ-010/S-4"];
    const result = supersededReviews({ steps: STEPS, targets, reason: REASON, at: AT, level: "L1" });
    expect(result).toEqual([superseded("REQ-010/S-1", R1_AT)]);
    expect(STEPS).toEqual(before);
    expect(targets).toEqual(["REQ-010/S-1", "REQ-010/S-2", "REQ-010/S-3", "REQ-010/S-4"]);
  });

  it("REQ-036/S-2/AC-1 returns the records in the order of the targets", () => {
    const result = supersededReviews({ steps: STEPS, targets: ["REQ-010/S-5", "REQ-010/S-1"], reason: REASON, at: AT, level: "L1" });
    expect(result).toEqual([superseded("REQ-010/S-5", R5_AT), superseded("REQ-010/S-1", R1_AT)]);
  });
});
