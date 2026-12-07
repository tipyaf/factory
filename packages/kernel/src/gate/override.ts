import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import type { GateRecord, OverrideRecord } from "../state/records.ts";
import type { Stage } from "./required-items.ts";
import { latestRecord } from "./run.ts";

/** A reason shorter than this, once trimmed, is refused. */
export const MIN_REASON_LENGTH = 10;

export interface OverrideInput {
  readonly records: readonly GateRecord[];
  readonly stage: Stage;
  readonly target: string;
  readonly reason: string;
  readonly by: string;
  readonly level: string;
  readonly at: string;
}

export type OverridePlan =
  | { readonly ok: false; readonly problems: readonly Problem[] }
  | { readonly ok: true; readonly override: OverrideRecord; readonly gate: GateRecord };

/** The two records a human override appends, or why it is refused (REQ-003/S-5, ADR-0052). Pure. */
export function planOverride(input: OverrideInput): OverridePlan {
  const latest = latestRecord(input.records, input.stage, input.target);
  const reason = input.reason.trim();
  const problems: Problem[] = [];
  if (latest === undefined) {
    problems.push(problem("OVERRIDE_NOTHING", `no ${input.stage} gate record for ${input.target}`, 1));
  }
  if (reason.length < MIN_REASON_LENGTH) {
    problems.push(problem("OVERRIDE_REASON", `the reason must have at least ${String(MIN_REASON_LENGTH)} characters`, 1));
  }
  if (latest === undefined || problems.length > 0) return { ok: false, problems };
  const { at, level, stage, target, by } = input;
  return {
    ok: true,
    override: { at, level, stage, target, by, reason, previous_result: latest.result },
    gate: { ...latest, at, result: "pass", overridden: true },
  };
}
