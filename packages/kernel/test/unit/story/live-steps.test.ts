import { describe, expect, it } from "vitest";
import { redBaseline } from "../../../src/story/integrity.ts";
import { reviewClosed } from "../../../src/story/review.ts";
import { nextAfterGreen, openDefect } from "../../../src/story/run.ts";
import { hasStep, liveSteps, type StepRecord } from "../../../src/story/steps.ts";

const S1 = "REQ-010/S-1";
const S2 = "REQ-010/S-2";
const S3 = "REQ-010/S-3";

function at(minute: number): string {
  return `2026-12-07T10:${String(minute).padStart(2, "0")}:00.000Z`;
}

function step(target: string, name: string, minute: number, extra: Record<string, unknown> = {}): StepRecord {
  return { at: at(minute), level: "L0", target, step: name, ...extra } as unknown as StepRecord;
}

function name(record: StepRecord): string {
  return record.step;
}

function live(records: readonly StepRecord[]): StepRecord[] {
  const result: unknown = liveSteps(records);
  return result as StepRecord[];
}

const RECORDS: readonly StepRecord[] = [
  step(S1, "started", 1),
  step(S2, "started", 2),
  step(S1, "red", 3, { fingerprints: { a: "1" } }),
  step(S3, "started", 4),
  step(S1, "review", 5, { findings: [] }),
  step(S2, "red", 6, { fingerprints: { b: "1" } }),
  step(S1, "defect", 7, { kind: "stuck", problems: [] }),
  step(S3, "restarted", 8),
  step(S1, "restarted", 9),
  step(S3, "red", 10, { fingerprints: { c: "1" } }),
  step(S1, "started", 11),
  step(S3, "restarted", 12),
];

describe("REQ-034/S-2 the live view of the steps", () => {
  it("REQ-034/S-2/AC-2 leaves out a restarted target's records before its latest restart, in input order", () => {
    const copy = structuredClone(RECORDS);
    const result = live(RECORDS);
    expect(result).toEqual([RECORDS[1], RECORDS[5], RECORDS[8], RECORDS[10], RECORDS[11]]);
    expect(result.filter((record) => record.target === S1).map(name)).toEqual(["restarted", "started"]);
    expect(result.filter((record) => record.target === S3).map(name)).toEqual(["restarted"]);
    expect(RECORDS).toEqual(copy);

    const plain = RECORDS.filter((record) => name(record) !== "restarted");
    expect(live(plain)).toEqual(plain);
  });

  it("REQ-034/S-2/AC-2 the loop's readers find no red, review or defect of the old attempt", () => {
    expect(redBaseline(RECORDS, S1)).toEqual({ kind: "files", fingerprints: { a: "1" } });
    const result = live(RECORDS);
    expect(redBaseline(result, S1)).toBeUndefined();
    expect(hasStep(result, S1, "review")).toBe(false);
    expect(openDefect(result, [], S1)).toBeUndefined();
  });

  it("REQ-034/S-2/AC-2 a story restarted after its review is reviewed again", () => {
    const finding = { title: "Double is wrong", severity: "high", criterion: `${S1}/AC-1`, proof: { command: "false", output: "it fails" }, class: "fix" };
    const records = [
      step(S1, "started", 1),
      step(S1, "red", 2, { fingerprints: { a: "1" } }),
      step(S1, "green", 3),
      step(S1, "review", 4, { findings: [finding] }),
      step(S1, "review_red", 5, { fingerprints: { a: "2" } }),
      step(S1, "restarted", 6),
      step(S1, "started", 7),
      step(S1, "red", 8, { fingerprints: { a: "3" } }),
    ];
    const result = live(records);
    expect(nextAfterGreen(result, S1)).toBe("review");
    expect(reviewClosed(result, S1)).toBe(false);
    expect(redBaseline(result, S1)).toEqual({ kind: "files", fingerprints: { a: "3" } });
  });
});
