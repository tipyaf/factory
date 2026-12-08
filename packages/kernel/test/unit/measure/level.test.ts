import { describe, expect, it } from "vitest";
import { levelCheck } from "../../../src/measure/level.ts";
import type { GateRecord, OverrideRecord } from "../../../src/state/records.ts";
import type { StepRecord } from "../../../src/story/steps.ts";

function at(minute: number): string {
  return `2026-12-07T10:${String(minute).padStart(2, "0")}:00.000Z`;
}

function landed(target: string, minute: number, level = "L1"): StepRecord {
  return { at: at(minute), level, target, step: "landed" };
}

function build(target: string, minute: number, result: "pass" | "fail", level = "L1"): GateRecord {
  return { at: at(minute), level, stage: "build", target, result, problems: [], fingerprints: {}, overridden: false };
}

function override(target: string, minute: number, level = "L1"): OverrideRecord {
  return { at: at(minute), level, stage: "build", target, by: "someone", reason: "corrected", previous_result: "fail" };
}

/** A passing build gate then a landing for each target, one minute apart. */
function clean(targets: readonly string[], level: string, start = 0): { steps: StepRecord[]; gates: GateRecord[] } {
  return {
    steps: targets.map((target, i) => landed(target, start + i * 2 + 1, level)),
    gates: targets.map((target, i) => build(target, start + i * 2, "pass", level)),
  };
}

describe("REQ-012/S-1 levelCheck", () => {
  it("REQ-012/S-1/AC-1 clean landings count", () => {
    const { steps, gates } = clean(["REQ-010/S-1", "REQ-010/S-2", "REQ-010/S-3"], "L1");
    const result = levelCheck({ level: "L1", steps, gates, overrides: [] });
    expect(result).toMatchObject({ from: "L1", to: "L2", count: 3, threshold: 10, met: false });
    expect(result.bypasses).toEqual([]);
  });

  it("REQ-012/S-1/AC-1 ten clean landings meet the threshold", () => {
    const targets = Array.from({ length: 10 }, (_, i) => `REQ-010/S-${String(i + 1)}`);
    const { steps, gates } = clean(targets, "L1");
    expect(levelCheck({ level: "L1", steps, gates, overrides: [] })).toMatchObject({ count: 10, threshold: 10, met: true });
  });

  it("REQ-012/S-1/AC-2 a correction resets the count", () => {
    const [a, b, c, d, e] = ["REQ-010/S-1", "REQ-010/S-2", "REQ-010/S-3", "REQ-010/S-4", "REQ-010/S-5"] as const;
    const gates = [build(a, 0, "pass"), build(b, 2, "pass"), build(d, 6, "pass"), build(e, 8, "pass")];
    const steps = [landed(a, 1), landed(b, 3), landed(d, 7), landed(e, 10)];
    const overrides = [override(c, 5), override(e, 9)];
    expect(levelCheck({ level: "L1", steps, gates, overrides })).toMatchObject({ count: 0, met: false });

    const withoutE = levelCheck({ level: "L1", steps: steps.slice(0, 3), gates, overrides: overrides.slice(0, 1) });
    expect(withoutE).toMatchObject({ count: 1, met: false });
  });

  it("REQ-012/S-1/AC-2 an override earlier than the landing of its target still resets", () => {
    const [a, b] = ["REQ-010/S-1", "REQ-010/S-2"] as const;
    const gates = [build(a, 0, "pass"), build(b, 3, "pass")];
    const steps = [landed(a, 1), landed(b, 4)];
    const overrides = [override(b, 2)];
    expect(levelCheck({ level: "L1", steps, gates, overrides })).toMatchObject({ count: 0 });
  });

  it("REQ-012/S-1/AC-3 other levels are ignored", () => {
    const l0 = clean(Array.from({ length: 12 }, (_, i) => `REQ-010/S-${String(i + 1)}`), "L0");
    const l1 = clean(["REQ-010/S-20", "REQ-010/S-21"], "L1", 30);
    const steps = [...l0.steps, ...l1.steps];
    const gates = [...l0.gates, ...l1.gates];
    // An override at L0 must not reset the L1 count.
    const overrides = [override("REQ-010/S-20", 40, "L0")];
    expect(levelCheck({ level: "L1", steps, gates, overrides })).toMatchObject({ from: "L1", to: "L2", count: 2, met: false });
  });

  it("REQ-012/S-1/AC-3 another level is not computable", () => {
    const { steps, gates } = clean(["REQ-010/S-1", "REQ-010/S-2"], "L2");
    const result = levelCheck({ level: "L2", steps, gates, overrides: [] });
    expect(result).toMatchObject({ from: "L2", computable: false });
    expect(result).not.toHaveProperty("count");
  });

  it("REQ-012/S-1/AC-4 a landing without a passing build gate is a bypass", () => {
    const [a, b] = ["REQ-010/S-1", "REQ-010/S-2"] as const;
    const gates = [build(a, 0, "fail"), build(b, 2, "pass")];
    const steps = [landed(a, 1), landed(b, 3)];
    const result = levelCheck({ level: "L1", steps, gates, overrides: [] });
    expect(result.bypasses).toEqual([{ target: a, at: at(1) }]);
  });

  it("REQ-012/S-1/AC-4 a passing build gate after the landing does not cover it, at any level", () => {
    const [a, b] = ["REQ-010/S-1", "REQ-010/S-2"] as const;
    const gates = [build(a, 2, "pass", "L0"), build(b, 0, "pass", "L0")];
    const steps = [landed(a, 1, "L0"), landed(b, 3, "L0")];
    const result = levelCheck({ level: "L1", steps, gates, overrides: [] });
    expect(result.bypasses).toEqual([{ target: a, at: at(1) }]);
  });
});
