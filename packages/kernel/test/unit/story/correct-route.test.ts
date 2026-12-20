import { describe, expect, it } from "vitest";
import { planCorrection } from "../../../src/story/correct.ts";
import type { StepName, StepRecord } from "../../../src/story/steps.ts";

const S1 = "REQ-010/S-1";
const S2 = "REQ-010/S-2";
const S3 = "REQ-010/S-3";
const S4 = "REQ-010/S-4";

function record(target: string, step: StepName, at: string, extra: Partial<StepRecord> = {}): StepRecord {
  return { at, level: "L1", target, step, ...extra };
}

const FINDING = { title: "One does not double", severity: "high" as const, criterion: `${S1}/AC-1`, proof: { command: "false", output: "it fails" }, class: "fix" as const };

const STEPS: readonly StepRecord[] = [
  record(S1, "started", "2026-01-01T00:00:00Z"),
  record(S1, "green", "2026-01-01T00:00:01Z"),
  record(S1, "review", "2026-01-01T00:00:02Z", { findings: [FINDING] }),
  record(S1, "defect", "2026-01-01T00:00:03Z", { kind: "review_red_failed", problems: [] }),
  record(S2, "started", "2026-01-01T00:00:00Z"),
  record(S2, "green", "2026-01-01T00:00:01Z"),
  record(S3, "started", "2026-01-01T00:00:00Z"),
  record(S3, "green", "2026-01-01T00:00:01Z"),
  record(S3, "landed", "2026-01-01T00:00:02Z"),
  record(S4, "started", "2026-01-01T00:00:00Z"),
  record(S4, "green", "2026-01-01T00:00:01Z"),
  record(S4, "review", "2026-01-01T00:00:02Z", { findings: [{ ...FINDING, criterion: `${S4}/AC-1` }] }),
];

const BASE = { steps: STEPS, reason: "the proof cites a host test", cause: "test", by: "Ada", level: "L1", at: "2026-01-02T00:00:00Z" };

function messages(target: string, defectOpen: boolean): string[] {
  const plan = planCorrection({ ...BASE, target, defectOpen });
  expect(plan.ok).toBe(false);
  if (plan.ok) return [];
  expect(plan.problems.map((item) => item.code)).toEqual(["CORRECT_NOT_LANDED"]);
  return plan.problems.map((item) => item.message);
}

describe("REQ-049/S-3 a refused correction of an unlanded reviewed story names the retry route", () => {
  it("REQ-049/S-3/AC-1 only an unlanded story with a current review and an open defect is told to retry with --new-review", () => {
    const [message] = messages(S1, true);
    expect(message).toContain(`fx story retry ${S1}`);
    expect(message).toContain("--new-review");
    expect(message).toContain("fx gate override");
    expect(messages(S2, false)).toEqual([`${S2} has not landed: correct it with fx story retry or fx gate override`]);
    expect(messages(S2, true)).toEqual([`${S2} has not landed: correct it with fx story retry or fx gate override`]);
    expect(messages(S4, false)).toEqual([`${S4} has not landed: correct it with fx story retry or fx gate override`]);
    const landed = planCorrection({ ...BASE, target: S3, defectOpen: false });
    expect(landed.ok).toBe(true);
    if (landed.ok) expect(landed.correction).toMatchObject({ target: S3, cause: "test", reason: BASE.reason });
  });
});
