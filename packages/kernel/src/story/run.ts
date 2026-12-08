import type { OverrideRecord } from "../state/records.ts";
import { reviewClosed } from "./review.ts";
import { hasStep, type StepRecord } from "./steps.ts";

/** Which of red and green still have to run, from the story branch's commit subjects, oldest first (REQ-004/S-7). Pure. */
export function planRun(target: string, subjects: readonly string[]): { red: boolean; green: boolean } {
  const red = subjects.indexOf(`test(${target}): red`);
  const green = subjects.lastIndexOf(`feat(${target}): green`);
  return { red: red === -1, green: red === -1 || green < red };
}

/** The target's latest defect, unless a `build` override of the target came at or after it (REQ-004 notes). Pure. */
export function openDefect(steps: readonly StepRecord[], overrides: readonly OverrideRecord[], target: string): StepRecord | undefined {
  const defect = steps.findLast((record) => record.target === target && record.step === "defect");
  if (defect === undefined) return undefined;
  const cleared = overrides.some((record) => record.target === target && record.stage === "build" && record.at >= defect.at);
  return cleared ? undefined : defect;
}

/** The step after green on a story with the review on: review, fix, or land, from state records only. Pure. */
export function nextAfterGreen(steps: readonly StepRecord[], target: string): "review" | "fix" | "land" {
  if (!hasStep(steps, target, "review")) return "review";
  return reviewClosed(steps, target) ? "land" : "fix";
}
