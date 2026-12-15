import type { OverrideRecord } from "../state/records.ts";
import { currentReview, reviewClosed } from "./review.ts";
import type { StepRecord } from "./steps.ts";

/** Which of red and green still have to run, from the story branch's commit subjects, oldest first (REQ-004/S-7). Pure. */
export function planRun(target: string, subjects: readonly string[]): { red: boolean; green: boolean } {
  const red = subjects.indexOf(`test(${target}): red`);
  const green = subjects.lastIndexOf(`feat(${target}): green`);
  return { red: red === -1, green: red === -1 || green < red };
}

/** An `answer` record of `questions.jsonl`. */
export interface AnswerRecord {
  readonly at: string;
  readonly id: string;
}

/** The ID of the question a `question` defect names, from its `QUESTION_OPEN` problem. Pure. */
function questionOf(defect: StepRecord): string | undefined {
  return (defect.problems ?? []).map((item) => /^question (\S+) is open/.exec(item.message)?.[1]).find((id) => id !== undefined);
}

/** The target's latest defect, unless a `build` override came at or after it, or, for a `question` defect, an answer to its question did (REQ-004 notes, REQ-012/S-7). Pure. */
export function openDefect(
  steps: readonly StepRecord[],
  overrides: readonly OverrideRecord[],
  target: string,
  answers: readonly AnswerRecord[] = [],
): StepRecord | undefined {
  const defect = steps.findLast((record) => record.target === target && record.step === "defect");
  if (defect === undefined) return undefined;
  const overridden = overrides.some((record) => record.target === target && record.stage === "build" && record.at >= defect.at);
  const id = defect.kind === "question" ? questionOf(defect) : undefined;
  const answered = id !== undefined && answers.some((record) => record.id === id && record.at >= defect.at);
  return overridden || answered ? undefined : defect;
}

/** The step after green on a story with the review on: review, fix, or land, from state records only. Pure. */
export function nextAfterGreen(steps: readonly StepRecord[], target: string): "review" | "fix" | "land" {
  if (currentReview(steps, target) === undefined) return "review";
  return reviewClosed(steps, target) ? "land" : "fix";
}

/** How long a pause lasts when the refusal did not say when the window resets. */
const DEFAULT_PAUSE_MS = 5 * 60 * 60 * 1000;

/** The end of a pause begun at `at`: the reset time, else 5 hours later (REQ-015/S-1). Pure. */
export function pauseUntil(resetsAt: string | null, at: string): string {
  return resetsAt ?? new Date(Date.parse(at) + DEFAULT_PAUSE_MS).toISOString();
}

/** The `until` of the target's latest `paused` record when it is later than `now`. Pure. */
export function pausedUntil(steps: readonly StepRecord[], target: string, now: string): string | undefined {
  const paused = steps.findLast((record) => record.target === target && record.step === "paused");
  return paused?.until !== undefined && paused.until > now ? paused.until : undefined;
}
