import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import { currentReview } from "./review.ts";
import type { StepRecord } from "./steps.ts";

export interface AmendStory {
  /** Story number ID, for example `S-2`. */
  readonly id: string;
  readonly dependsOn: readonly string[];
}

const BUILD_CHECKLIST = /\/checklists\/(?:build-S-[^/]+|acceptance)\.yaml$/;
const MIN_REASON = 10;

function number(id: string): number {
  return Number(id.replace(/^S-/, ""));
}

/** The target, then every story whose `depends_on` reaches it directly or through other stories, in story number order (REQ-016/S-3). Pure. */
export function amendTargets(stories: readonly AmendStory[], target: string): string[] {
  const reached = new Set<string>([target]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const story of stories) {
      if (!reached.has(story.id) && story.dependsOn.some((id) => reached.has(id))) {
        reached.add(story.id);
        grew = true;
      }
    }
  }
  return [...reached].sort((a, b) => number(a) - number(b));
}

/** The amended files: the changed files under the request folder, `build` and `acceptance` checklists and the `committed` paths left out. Pure. */
export function amendedFiles(changed: readonly string[], request: string, committed: readonly string[] = []): string[] {
  const prefix = `.factory/requests/${request}/`;
  const done = new Set(committed);
  return changed.filter((path) => path.startsWith(prefix) && !BUILD_CHECKLIST.test(path) && !done.has(path)).sort();
}

/** True when `--on` holds one request ID. Pure. */
export function isRequestId(value: string): boolean {
  return /^REQ-\d+$/.test(value);
}

export interface BranchState {
  readonly exists: boolean;
  readonly merged: boolean;
  /** True when a story of the branch's request has a `landed` step record. */
  readonly landed: boolean;
}

/** True when the destination branch is merged for good: it exists, is an ancestor of the main branch, and its request landed a story. Pure. */
export function amendBranchMerged(state: BranchState): boolean {
  return state.exists && state.merged && state.landed;
}

/** The problems of the amendment input: a reason of at least 10 characters once trimmed, and at least one amended file. Pure. */
export function checkAmendInput(reason: string, files: readonly string[]): Problem[] {
  const problems: Problem[] = [];
  if (files.length === 0) problems.push(problem("AMEND_NOTHING", "no file under the request folder differs from HEAD", 1));
  if (reason.trim().length < MIN_REASON) problems.push(problem("AMEND_REASON", `the reason needs at least ${String(MIN_REASON)} characters`, 1));
  return problems;
}

export interface AmendDecision {
  readonly problems: readonly Problem[];
  readonly targets: readonly string[];
  readonly gates: readonly { readonly result: string }[];
}

/** True when no problem was found and every target's gate passed. */
export function amendAccepted(input: AmendDecision): boolean {
  return input.problems.length === 0 && input.gates.length >= input.targets.length && input.gates.every((gate) => gate.result === "pass");
}

export interface SupersededInput {
  readonly steps: readonly StepRecord[];
  readonly targets: readonly string[];
  readonly reason: string;
  readonly at: string;
  readonly level: string;
}

/** One `review_superseded` record per target, in order, that has a current review and has not landed (REQ-036/S-2). Pure. */
export function supersededReviews(input: SupersededInput): StepRecord[] {
  const records: StepRecord[] = [];
  for (const target of input.targets) {
    if (input.steps.some((record) => record.target === target && record.step === "landed")) continue;
    const review = currentReview(input.steps, target);
    if (review === undefined) continue;
    records.push({ at: input.at, level: input.level, target, step: "review_superseded", source: "amend", reason: input.reason.trim(), reviewAt: review.at });
  }
  return records;
}
