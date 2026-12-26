import { checkCause, MIN_REASON_LENGTH } from "../gate/override.ts";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import type { Actor, CorrectionRecord, OverrideCause } from "../state/records.ts";
import { currentReview } from "./review.ts";
import type { StepRecord } from "./steps.ts";

export interface CorrectOptions {
  readonly reason: string;
  readonly cause: string;
  readonly commit?: string;
  readonly closes?: string;
}

const COMMIT_NAME = /^[0-9a-f]{7,64}$/i;
const ENTRY_ID = /^E-[0-9a-f]{12}(-[1-9][0-9]*)?$/;

/** True for a text that may be given to git as a commit. Pure. */
export function isCommitName(value: string): boolean {
  return COMMIT_NAME.test(value);
}

/** The `--reason`, `--cause` and optional `--commit` and `--closes` values, in any order; `undefined` for anything else. Pure. */
export function parseCorrectOptions(args: readonly string[]): CorrectOptions | undefined {
  const values = new Map<string, string>();
  for (let index = 0; index < args.length; index += 2) {
    const name = args[index] ?? "";
    const value = args[index + 1];
    if (!["--reason", "--cause", "--commit", "--closes"].includes(name) || value === undefined || values.has(name)) return undefined;
    values.set(name, value);
  }
  const reason = values.get("--reason");
  const cause = values.get("--cause");
  if (reason === undefined || cause === undefined) return undefined;
  const commit = values.get("--commit");
  const closes = values.get("--closes");
  return { reason, cause, ...(commit === undefined ? {} : { commit }), ...(closes === undefined ? {} : { closes }) };
}

export interface CorrectInput extends CorrectOptions {
  readonly actor?: Actor;
  readonly steps: readonly StepRecord[];
  readonly target: string;
  readonly by: string;
  readonly level: string;
  readonly at: string;
  /** True when the target has an open defect: the route `fx story retry --new-review` needs one. */
  readonly defectOpen?: boolean;
  /** True when `commit` names a commit of the checkout. */
  readonly commitFound?: boolean;
}

export type CorrectionPlan = { readonly ok: false; readonly problems: readonly Problem[] } | { readonly ok: true; readonly correction: CorrectionRecord };

/** The record of a human correction of a landed story, or why it is refused (REQ-020/S-6). Pure. */
export function planCorrection(input: CorrectInput): CorrectionPlan {
  const problems: Problem[] = [];
  if (!input.steps.some((step) => step.target === input.target && step.step === "landed")) {
    const route = input.defectOpen === true && currentReview(input.steps, input.target) !== undefined;
    const message = route
      ? `${input.target} has not landed: commit the person's fix on its branch (host test files, or a code fix with the subject "feat(${input.target}): review fix"), then run fx story retry ${input.target} --reason "<text>" --cause <cause> --new-review to withdraw the review and its proofs, or use fx gate override`
      : `${input.target} has not landed: correct it with fx story retry or fx gate override`;
    problems.push(problem("CORRECT_NOT_LANDED", message, 1));
  }
  const reason = input.reason.trim();
  if (reason.length < MIN_REASON_LENGTH) {
    problems.push(problem("OVERRIDE_REASON", `the reason must have at least ${String(MIN_REASON_LENGTH)} characters`, 1));
  }
  const badCause = checkCause(input.cause);
  if (badCause !== undefined) problems.push(badCause);
  else if (input.cause === "") problems.push(problem("OVERRIDE_CAUSE", "the cause must be one of code, test, spec, environment, kernel", 1));
  if (input.commit !== undefined && !(isCommitName(input.commit) && input.commitFound === true)) {
    problems.push(problem("CORRECT_COMMIT", "`--commit` must be 7 to 64 hexadecimal characters that name a commit of the checkout", 1));
  }
  if (input.closes !== undefined && !ENTRY_ID.test(input.closes)) {
    problems.push(problem("CORRECT_CLOSES", "`--closes` must be an entry id: `E-` and 12 hexadecimal characters, with an optional `-<number>`", 1));
  }
  if (problems.length > 0) return { ok: false, problems };
  const { at, level, target, by, commit, closes, actor } = input;
  return { ok: true, correction: { at, level, target, by, reason, cause: input.cause as OverrideCause, ...(commit === undefined ? {} : { commit }), ...(closes === undefined ? {} : { closes }), ...(actor === undefined ? {} : { actor }) } };
}
