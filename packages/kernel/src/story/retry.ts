import { fingerprintText } from "../gate/fingerprint.ts";
import { checkCause, MIN_REASON_LENGTH } from "../gate/override.ts";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import type { Actor, GateRecord, OverrideCause, OverrideRecord } from "../state/records.ts";
import { currentReview } from "./review.ts";
import { openDefect } from "./run.ts";
import type { StepRecord } from "./steps.ts";

export interface RetryInput {
  readonly actor?: Actor;
  readonly cause?: string;
  readonly newReview?: boolean;
  /** The story body changed since its live `red` step was written (REQ-049/S-5). */
  readonly bodyChangedSinceRed?: boolean;
  readonly keepRed?: boolean;
  readonly steps: readonly StepRecord[];
  readonly overrides: readonly OverrideRecord[];
  readonly target: string;
  readonly reason: string;
  readonly by: string;
  readonly level: string;
  readonly at: string;
}

export type RetryPlan =
  | { readonly ok: false; readonly problems: readonly Problem[] }
  | { readonly ok: true; readonly override: OverrideRecord; readonly gate: GateRecord; readonly superseded?: StepRecord };

/** Fingerprint of the story text after its front matter, line endings normalized and trailing whitespace removed. Pure. */
export function storyBodyFingerprint(text: string): string {
  const lines = text.replace(/\r\n/g, "\n").split("\n").map((line) => line.trimEnd());
  const close = lines[0] === "---" ? lines.indexOf("---", 1) : -1;
  return fingerprintText(lines.slice(close + 1).join("\n"));
}

/** True when the story body differs from the one recorded by its red step, or none was recorded. Pure. */
export function storyBodyChanged(recorded: string | undefined, text: string): boolean {
  return recorded === undefined || recorded !== storyBodyFingerprint(text);
}

/** The override and gate records that clear a story's open defect, or why the retry is refused (REQ-006/S-2). Pure. */
export function planRetry(input: RetryInput): RetryPlan {
  const { at, level, target, by, cause, actor } = input;
  const reason = input.reason.trim();
  const defect = openDefect(input.steps, input.overrides, target);
  const problems: Problem[] = [];
  if (reason.length < MIN_REASON_LENGTH) {
    problems.push(problem("OVERRIDE_REASON", `the reason must have at least ${String(MIN_REASON_LENGTH)} characters`, 1));
  }
  const badCause = checkCause(cause);
  if (badCause !== undefined) problems.push(badCause);
  if (defect === undefined) problems.push(problem("RETRY_NOTHING", `${target} has no open defect`, 1));
  const current = currentReview(input.steps, target);
  if (defect !== undefined && input.newReview === true && current === undefined) problems.push(problem("RETRY_NO_REVIEW", `${target} has no current review to withdraw`, 1));
  if (defect !== undefined && cause === "spec" && input.bodyChangedSinceRed === true && input.keepRed !== true) {
    problems.push(problem("RETRY_RED_KEPT", `${target} keeps its red commit, written for the story text as it was, and the text changed since: run fx story restart ${target} --reason "<text>" --cause spec to write the red again, or run this retry with --keep-red when the red tests still prove the story`, 1));
  }
  if (defect === undefined || problems.length > 0) return { ok: false, problems };
  const review = cause === "spec" || input.newReview === true ? current : undefined;
  return {
    ok: true,
    override: { at, level, stage: "build", target, by, reason, previous_result: "fail", ...(cause === undefined ? {} : { cause: cause as OverrideCause }), ...(actor === undefined ? {} : { actor }) },
    gate: { at, level, stage: "build", target, result: "fail", problems: defect.problems ?? [], fingerprints: {}, overridden: true },
    ...(review === undefined ? {} : { superseded: { at, level, target, step: "review_superseded", source: "retry", reason, reviewAt: review.at } satisfies StepRecord }),
  };
}
