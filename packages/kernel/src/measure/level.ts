import type { CorrectionRecord, GateRecord, OverrideRecord } from "../state/records.ts";
import type { StepRecord } from "../story/steps.ts";

/** Consecutive stories without a human correction needed to leave L1 (ADR-0052). */
const L1_THRESHOLD = 10;

export interface Bypass {
  readonly target: string;
  readonly at: string;
}

export type LevelCheck =
  | {
      readonly from: "L1";
      readonly to: "L2";
      readonly count: number;
      readonly threshold: number;
      readonly met: boolean;
      readonly bypasses: readonly Bypass[];
      /** Test-only landings at L1 left out of the count. */
      readonly testsOnly?: number;
    }
  | { readonly from: string; readonly computable: false; readonly bypasses: readonly Bypass[] };

export interface LevelCheckInput {
  readonly level: string;
  readonly steps: readonly StepRecord[];
  readonly gates: readonly GateRecord[];
  readonly overrides: readonly OverrideRecord[];
  readonly corrections?: readonly CorrectionRecord[];
  /** Full IDs of the `kind: tests` stories. */
  readonly testsOnly?: readonly string[];
}

/** Every landing of a target with no passing build gate at or before it, at any level. */
function findBypasses(steps: readonly StepRecord[], gates: readonly GateRecord[]): Bypass[] {
  return steps
    .filter((step) => step.step === "landed")
    .filter(
      (landing) =>
        !gates.some(
          (gate) => gate.stage === "build" && gate.result === "pass" && gate.target === landing.target && gate.at <= landing.at,
        ),
    )
    .map((landing) => ({ target: landing.target, at: landing.at }));
}

/** Promotion counter of a level plus the landings that bypassed the build gate. */
export function levelCheck(input: LevelCheckInput): LevelCheck {
  const bypasses = findBypasses(input.steps, input.gates);
  if (input.level !== "L1") return { from: input.level, computable: false, bypasses };

  const humans = [...input.overrides, ...(input.corrections ?? [])].filter((record) => record.level === "L1");
  const corrected = new Set(humans.map((record) => record.target));
  const testsOnly = new Set(input.testsOnly ?? []);
  const landings = input.steps.filter((step) => step.level === "L1" && step.step === "landed");
  const events = [
    ...humans.map((record) => ({ at: record.at, target: record.target, landed: false })),
    ...landings.filter((step) => !testsOnly.has(step.target)).map((step) => ({ at: step.at, target: step.target, landed: true })),
  ].sort((a, b) => a.at.localeCompare(b.at));

  let count = 0;
  for (const event of events) {
    count = event.landed && !corrected.has(event.target) ? count + 1 : 0;
  }
  const skipped = landings.filter((step) => testsOnly.has(step.target)).length;
  return { from: "L1", to: "L2", count, threshold: L1_THRESHOLD, met: count >= L1_THRESHOLD, bypasses, testsOnly: skipped };
}
