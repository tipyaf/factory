import { describe, expect, it } from "vitest";
import { levelCheck } from "../../../src/measure/level.ts";
import type { CorrectionRecord, GateRecord, OverrideRecord } from "../../../src/state/records.ts";
import type { Stage } from "../../../src/gate/required-items.ts";
import type { StepName, StepRecord } from "../../../src/story/steps.ts";

function at(minute: number): string {
  return `2026-12-07T10:${String(minute).padStart(2, "0")}:00.000Z`;
}

function landed(target: string, minute: number, level = "L1"): StepRecord {
  return step(target, minute, "landed", level);
}

function step(target: string, minute: number, name: StepName, level = "L1"): StepRecord {
  return { at: at(minute), level, target, step: name };
}

function build(target: string, minute: number, result: "pass" | "fail", level = "L1", stage: Stage = "build"): GateRecord {
  return { at: at(minute), level, stage, target, result, problems: [], fingerprints: {}, overridden: false };
}

function override(target: string, minute: number, level = "L1"): OverrideRecord {
  return { at: at(minute), level, stage: "build", target, by: "someone", reason: "corrected", previous_result: "fail" };
}

function correction(target: string, minute: number, level = "L1"): CorrectionRecord {
  return { at: at(minute), level, target, by: "someone", reason: "changed by hand after landing", cause: "kernel" };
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
    const targets = ["REQ-010/S-1", "REQ-010/S-2", "REQ-010/S-3"];
    const { steps, gates } = clean(targets, "L1", 10);
    // Red, green and defect records of the same stories are not landings.
    const others = targets.flatMap((target) => [step(target, 1, "red"), step(target, 2, "green"), step(target, 3, "defect")]);
    const result = levelCheck({ level: "L1", steps: [...others, ...steps], gates, overrides: [] });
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
    const [a, b, c, d] = ["REQ-010/S-1", "REQ-010/S-2", "REQ-010/S-3", "REQ-010/S-4"] as const;
    // C only has a red step, never landed; D only has a passing gate of another stage.
    const gates = [build(a, 2, "pass", "L0"), build(b, 0, "pass", "L0"), build(d, 4, "pass", "L0", "specs")];
    const steps = [landed(a, 1, "L0"), landed(b, 3, "L0"), step(c, 4, "red", "L0"), landed(d, 5, "L0")];
    const result = levelCheck({ level: "L1", steps, gates, overrides: [] });
    expect(result.bypasses).toEqual([
      { target: a, at: at(1) },
      { target: d, at: at(5) },
    ]);
  });

  it("REQ-012/S-1/AC-4 a passing build gate at the very instant of the landing covers it", () => {
    const a = "REQ-010/S-1";
    const result = levelCheck({ level: "L1", steps: [landed(a, 1)], gates: [build(a, 1, "pass")], overrides: [] });
    expect(result.bypasses).toEqual([]);
  });
});

describe("REQ-020/S-6 levelCheck with hand corrections and test-only stories", () => {
  const [a, b, c] = ["REQ-001/S-1", "REQ-001/S-2", "REQ-001/S-3"] as const;
  const gates = [build(a, 0, "pass"), build(b, 0, "pass"), build(c, 0, "pass")];
  const steps = [landed(a, 1), landed(b, 2), landed(c, 4)];

  it("REQ-020/S-6/AC-1 a correction record resets the count and its target never counts", () => {
    const result = levelCheck({ level: "L1", steps, gates, overrides: [], corrections: [correction(b, 3)], testsOnly: [] });
    expect(result).toMatchObject({ count: 1, met: false });
  });

  it("REQ-020/S-6/AC-1 only a correction record at L1 resets the count", () => {
    const corrections = [correction(b, 3, "L0"), correction(c, 5)];
    // The L0 correction of B leaves A and B counted; the L1 correction of C resets after its landing.
    expect(levelCheck({ level: "L1", steps, gates, overrides: [], corrections, testsOnly: [] })).toMatchObject({ count: 0 });
    expect(levelCheck({ level: "L1", steps, gates, overrides: [], corrections: corrections.slice(0, 1), testsOnly: [] })).toMatchObject({ count: 3 });
  });

  it("REQ-020/S-6/AC-2 test-only landings neither count nor reset", () => {
    const t = "REQ-002/S-1";
    const result = levelCheck({
      level: "L1",
      steps: [landed("REQ-001/S-1", 1), landed(t, 2), landed("REQ-001/S-2", 3)],
      gates: [build("REQ-001/S-1", 0, "pass"), build(t, 0, "pass"), build("REQ-001/S-2", 0, "pass")],
      overrides: [],
      corrections: [],
      testsOnly: [t],
    });
    expect(result).toMatchObject({ count: 2, testsOnly: 1 });
  });

  it("REQ-020/S-6/AC-2 an override or a correction of a test-only story still resets the count", () => {
    const t = "REQ-002/S-1";
    const base = {
      level: "L1",
      steps: [landed("REQ-001/S-1", 1), landed(t, 2), landed("REQ-001/S-2", 4)],
      gates: [build("REQ-001/S-1", 0, "pass"), build(t, 0, "pass"), build("REQ-001/S-2", 0, "pass")],
      testsOnly: [t],
    };
    expect(levelCheck({ ...base, overrides: [override(t, 3)], corrections: [] })).toMatchObject({ count: 1 });
    expect(levelCheck({ ...base, overrides: [], corrections: [correction(t, 3)] })).toMatchObject({ count: 1 });
  });
});
