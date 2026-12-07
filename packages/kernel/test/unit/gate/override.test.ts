import { describe, expect, it } from "vitest";
import { MIN_REASON_LENGTH, planOverride, type OverrideInput } from "../../../src/gate/override.ts";
import type { GateRecord } from "../../../src/state/records.ts";

const FAILED: GateRecord = {
  at: "2026-12-07T09:00:00.000Z",
  level: "L0",
  stage: "specs",
  target: "REQ-010/S-1",
  result: "fail",
  problems: [{ path: "a.md", line: 3, code: "AC_STRUCTURE", message: "missing `Level:` line" }],
  fingerprints: { "a.md": "sha256:1" },
  overridden: false,
};

function input(overrides: Partial<OverrideInput> = {}): OverrideInput {
  return {
    records: [FAILED],
    stage: "specs",
    target: "REQ-010/S-1",
    reason: "  AC-2 is fine as written  ",
    by: "Ada",
    level: "L1",
    at: "2026-12-07T10:00:00.000Z",
    ...overrides,
  };
}

describe("REQ-003/S-5 human override, in memory", () => {
  it("REQ-003/S-5/AC-1 the plan holds both records", () => {
    const passed = { ...FAILED, result: "pass" as const, at: "2026-12-07T09:30:00.000Z" };
    expect(planOverride(input({ records: [FAILED, { ...FAILED, stage: "build" }, { ...FAILED, target: "REQ-010/S-2" }] }))).toEqual({
      ok: true,
      override: {
        at: "2026-12-07T10:00:00.000Z",
        level: "L1",
        stage: "specs",
        target: "REQ-010/S-1",
        by: "Ada",
        reason: "AC-2 is fine as written",
        previous_result: "fail",
      },
      gate: { ...FAILED, at: "2026-12-07T10:00:00.000Z", result: "pass", overridden: true },
    });
    const plan = planOverride(input({ records: [FAILED, passed] }));
    expect(plan.ok && plan.override.previous_result).toBe("pass");
  });

  it("REQ-003/S-5/AC-2 the reason needs ten characters once trimmed", () => {
    expect(MIN_REASON_LENGTH).toBe(10);
    expect(planOverride(input({ reason: "  123456789  " }))).toEqual({
      ok: false,
      problems: [{ code: "OVERRIDE_REASON", message: "the reason must have at least 10 characters", line: 1 }],
    });
    expect(planOverride(input({ reason: "1234567890" })).ok).toBe(true);
  });

  it("REQ-003/S-5/AC-3 nothing to override", () => {
    expect(planOverride(input({ records: [], reason: "short" }))).toEqual({
      ok: false,
      problems: [
        { code: "OVERRIDE_NOTHING", message: "no specs gate record for REQ-010/S-1", line: 1 },
        { code: "OVERRIDE_REASON", message: "the reason must have at least 10 characters", line: 1 },
      ],
    });
    expect(planOverride(input({ stage: "build" })).ok).toBe(false);
  });
});
