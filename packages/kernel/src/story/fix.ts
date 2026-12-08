import type { ClassifiedFinding } from "./review.ts";
import type { StepRecord } from "./steps.ts";

/** The `fix` findings of the target's latest review, or none once a `review_fixed` record follows it. Pure. */
export function fixFindings(records: readonly StepRecord[], target: string): readonly ClassifiedFinding[] {
  const mine = records.filter((record) => record.target === target);
  const review = mine.findLast((record) => record.step === "review");
  if (review === undefined || mine.some((record, index) => record.step === "review_fixed" && index > mine.lastIndexOf(review))) return [];
  return (review.findings ?? []).filter((item) => item.class === "fix");
}
