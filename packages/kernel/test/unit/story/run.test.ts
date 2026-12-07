import { describe, expect, it } from "vitest";
import type { OverrideRecord } from "../../../src/state/records.ts";
import { openDefect, planRun } from "../../../src/story/run.ts";
import type { StepRecord } from "../../../src/story/steps.ts";

const T = "REQ-010/S-1";
const RED = `test(${T}): red`;
const GREEN = `feat(${T}): green`;

function defect(at: string, target = T): StepRecord {
  return { at, level: "L0", target, step: "defect", kind: "stuck", problems: [] };
}

function override(at: string, extra: Partial<OverrideRecord> = {}): OverrideRecord {
  return { at, level: "L0", stage: "build", target: T, by: "Ada", reason: "fixed the playbook", previous_result: "fail", ...extra };
}

describe("REQ-004/S-7 resume decisions", () => {
  it("REQ-004/S-7/AC-2 red and green are skipped from the story branch commits only", () => {
    expect(planRun(T, [])).toEqual({ red: true, green: true });
    expect(planRun(T, [RED])).toEqual({ red: false, green: true });
    expect(planRun(T, [RED, GREEN])).toEqual({ red: false, green: false });
    expect(planRun(T, [RED, "fix: tidy", GREEN])).toEqual({ red: false, green: false });
    expect(planRun(T, [GREEN, RED])).toEqual({ red: false, green: true });
    expect(planRun(T, ["test(REQ-010/S-2): red", "feat(REQ-010/S-2): green"])).toEqual({ red: true, green: true });
  });

  it("REQ-004/S-7/AC-4 a defect is open until a later build override of the same target", () => {
    const first = defect("2026-12-07T10:00:00.000Z");
    const last = defect("2026-12-07T11:00:00.000Z");
    expect(openDefect([], [], T)).toBeUndefined();
    expect(openDefect([first, defect("2026-12-07T12:00:00.000Z", "REQ-010/S-2"), last], [], T)).toBe(last);
    expect(openDefect([first, last], [override("2026-12-07T10:30:00.000Z")], T)).toBe(last);
    expect(openDefect([first], [override("2026-12-07T10:30:00.000Z")], T)).toBeUndefined();
    expect(openDefect([first], [override("2026-12-07T10:00:00.000Z")], T)).toBeUndefined();
    expect(openDefect([first], [override("2026-12-07T10:30:00.000Z", { stage: "specs" })], T)).toBe(first);
    expect(openDefect([first], [override("2026-12-07T10:30:00.000Z", { target: "REQ-010/S-2" })], T)).toBe(first);
    expect(openDefect([{ ...first, step: "green" }], [], T)).toBeUndefined();
    expect(openDefect([first, defect("2026-12-07T12:00:00.000Z", "REQ-010/S-2")], [], T)).toBe(first);
    expect(openDefect([], [override("2026-12-07T10:30:00.000Z")], T)).toBeUndefined();
  });
});
