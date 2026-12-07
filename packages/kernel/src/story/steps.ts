import type { RecordedProblem } from "../state/records.ts";

export type StepName = "started" | "red" | "green" | "landed" | "discard" | "defect";

export type DefectKind = "red_failed" | "stuck" | "test_tampering" | "conflict";

/** One line of `steps.jsonl` (REQ-004 notes). */
export interface StepRecord {
  readonly at: string;
  readonly level: string;
  readonly target: string;
  readonly step: StepName;
  /** `red`: fingerprint of every file under the component's `test/` folder, by path. */
  readonly fingerprints?: Readonly<Record<string, string>>;
  /** `discard`: the paths thrown away. */
  readonly paths?: readonly string[];
  /** `defect`. */
  readonly kind?: DefectKind;
  readonly problems?: readonly RecordedProblem[];
}

/** The records of one target, oldest first. */
export function stepsOf(records: readonly StepRecord[], target: string): StepRecord[] {
  return records.filter((record) => record.target === target);
}

export function hasStep(records: readonly StepRecord[], target: string, step: StepName): boolean {
  return records.some((record) => record.target === target && record.step === step);
}
