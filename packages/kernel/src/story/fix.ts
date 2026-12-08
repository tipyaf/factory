import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import type { ClassifiedFinding, Replay } from "./review.ts";
import type { StepRecord } from "./steps.ts";

/** The `fix` findings of the target's latest review, or none once a `review_fixed` record follows it. Pure. */
export function fixFindings(records: readonly StepRecord[], target: string): readonly ClassifiedFinding[] {
  const mine = records.filter((record) => record.target === target);
  const review = mine.findLast((record) => record.step === "review");
  if (review === undefined || mine.some((record, index) => record.step === "review_fixed" && index > mine.lastIndexOf(review))) return [];
  return (review.findings ?? []).filter((item) => item.class === "fix");
}

/**
 * True when every problem of the fix round's red gate is a test naming a finding's criterion that already passes on
 * the green code: the findings are test gaps (a surviving mutant, a missing test), fixed by tests only. Pure.
 */
export function isTestGap(problems: readonly Problem[]): boolean {
  return problems.length > 0 && problems.every((item) => item.code === "RED_NOT_FAILING" && item.path !== undefined);
}

/** Problems of a test gap's closing: one `PROOF_STILL_FAILS` per finding whose proof, replayed after the new tests, does not succeed. Pure. */
export function gapProblems(findings: readonly ClassifiedFinding[], replays: readonly Replay[]): Problem[] {
  return findings.flatMap((item, index) => {
    const replay = replays[index];
    if (replay !== undefined && !replay.timedOut && replay.exitCode === 0) return [];
    const how = replay === undefined ? "was not replayed" : replay.timedOut ? "timed out" : `exits with ${String(replay.exitCode)}`;
    return [problem("PROOF_STILL_FAILS", `the proof of "${item.title}" ${how} with the new tests: ${item.proof.command}`, 1)];
  });
}
