import type { OverrideCause, RecordedProblem } from "../state/records.ts";
import type { Diagnosis } from "./diagnosis.ts";
import type { ClassifiedFinding } from "./review.ts";

export type StepName = "started" | "red" | "green" | "landed" | "discard" | "defect" | "dispute" | "ruling" | "review" | "review_red" | "review_fixed" | "review_superseded" | "paused" | "red_refused" | "environment_refused" | "request_checked" | "acceptance_fix" | "pr_opened" | "alert" | "verify" | "spec_written" | "spec_gated" | "spec_correction" | "architect_written" | "architect_gated" | "breakdown_written" | "breakdown_gated" | "context_restart" | "context_alert" | "context_tuned" | "restarted" | "design_validated" | "design_written" | "design_gated" | "design_skipped" | "scheduled" | "schedule_held" | "schedule_resumed" | "schedule_ended" | "need_judged" | "committing";
export type DefectKind = "red_failed" | "stuck" | "test_tampering" | "conflict" | "dispute_limit" | "ruling_failed" | "review_failed" | "review_red_failed" | "infrastructure" | "question" | "branch_moved";

export type RulingVerdict = "accepted" | "rejected";

/** The test files of a red record: their one fingerprint, and the full name of the commit that holds them (REQ-056/S-1). */
export interface TestsRecord {
  readonly fingerprint: string;
  readonly commit: string;
}

/** One line of `steps.jsonl` (REQ-004 notes). */
export interface StepRecord {
  readonly at: string;
  readonly level: string;
  readonly target: string;
  readonly step: StepName;
  /** `design_skipped`: where the answer that no screen changes comes from; its `reason` says why. */
  readonly screen_source?: "request" | "answer" | "component";
  /** `design_validated`: the person who validated, `git config user.name`. */
  readonly by?: string;
  /** `design_validated`: the validated gate's fingerprints; older red records: each test file's, by path. */
  readonly fingerprints?: Readonly<Record<string, string>>;
  /** `red`, `review_red`, accepted `ruling`: the test files and their commit. */
  readonly tests?: TestsRecord;
  /** `red`: fingerprint of the story body the red tests were written for (REQ-049/S-5). */
  readonly story?: string;
  /** `need_judged`: fingerprint of the text under `## Need`; its `run_id` and `result` are the verdict's (REQ-076/S-5). */
  readonly need?: string;
  /** `green`, `review_fixed`, `committing` of a green commit: the impacted tests skipped in the passing run, one line each; present only when there is one. */
  readonly skipped?: readonly string[];
  /** `discard`: the paths thrown away. */
  readonly paths?: readonly string[];
  /** `discard` of leftovers: the local ref of the commit that keeps a copy of them. */
  readonly kept?: string;
  /** `request_checked`: the failing test titles of each story, and those no story owns; present only when a test failed. */
  readonly attributed?: Readonly<Record<string, readonly string[]>>;
  readonly unattributed?: readonly string[];
  /** `discard` of out-of-scope changes: the agent that made them. */
  readonly agent?: string;
  /** `defect`. */
  readonly kind?: DefectKind;
  readonly problems?: readonly RecordedProblem[];
  /** `defect`: the verifier's diagnosis, or `null` when it gave none; absent when no verifier ran. */
  readonly diagnosis?: Diagnosis | null;
  /** `defect`: the last 4000 characters of the failed checks' output; absent when there was none. */
  readonly output?: string;
  /** `dispute` and `ruling` (REQ-009 notes): the number of the dispute, from 1. */
  readonly n?: number;
  /** `dispute`: the contested test, its title, the criterion, the claim and the evidence. */
  readonly test?: string;
  readonly title?: string;
  readonly criterion?: string;
  readonly claim?: string;
  readonly evidence?: string;
  /** `ruling`: the verdict and its reason; an accepted ruling also holds the new `tests`. */
  readonly verdict?: RulingVerdict;
  readonly reason?: string;
  /** `review_superseded`: the command that wrote the record, and the `at` of the `review` record it withdraws; its `reason` is the command's. */
  readonly source?: "retry" | "amend";
  readonly reviewAt?: string;
  /** `paused`: when the usage-limit window resets. */
  readonly until?: string;
  /** `environment_refused`: its problems are in `problems`. */
  /** `red_refused`: the attempt, from 1; its problems are in `problems`. */
  readonly attempt?: number;
  /** `red_refused`: true when the refusal is the pre-check's (lint and type check before the red gate), not the red gate's. */
  readonly precheck?: boolean;
  /** `review`: the findings with their class. */
  readonly findings?: readonly ClassifiedFinding[];
  /** `request_checked`: the integration tip, the result and each check's outcome. */
  readonly head?: string;
  /** `request_checked`: the system the checks ran on (`process.platform`). */
  readonly platform?: string;
  readonly result?: "pass" | "fail";
  readonly checks?: readonly { readonly name: string; readonly ok: boolean }[];
  /** `review_red`: the existing tests the round changed and the support files it changed; each present only when not empty. */
  readonly changedTests?: readonly { readonly file: string; readonly title: string }[];
  readonly supportChanged?: readonly string[];
  /** `pr_opened`: the URL of the request's pull request (`head` is the pushed tip). */
  readonly url?: string;
  /** `context_restart`, `context_alert` and `context_tuned` (REQ-035): the agent step and run, the context size and turn, the band, the alert, its detail. `context_tuned` (target `factory`) holds the configuration `before` and `after` and the `reasons`. */
  readonly agent_step?: string;
  readonly run_id?: string;
  readonly size?: number;
  readonly turn?: number;
  readonly band?: string;
  readonly alert?: string;
  readonly detail?: string;
  readonly before?: Readonly<Record<string, unknown>>;
  readonly after?: Readonly<Record<string, unknown>>;
  readonly reasons?: readonly string[];
  /** `alert` and `verify`: the run (`run_id` above), its step, the measure, its value and its threshold. */
  readonly run_step?: string;
  readonly metric?: string;
  readonly value?: number;
  readonly threshold?: number;
  /** `spec_correction`: the number of the correction run; its `stage` and `problems` say what it corrects. */
  readonly round?: number;
  /** `verify` and `spec_correction`: the gate's stage. */
  readonly stage?: string;
  /** `restarted` (REQ-034/S-2): the cause (its `reason` is the command's), the story tip put aside, the integration tip and the backup tag. */
  readonly cause?: OverrideCause;
  readonly from?: string;
  readonly integration?: string;
  readonly backup?: string;
  /** `committing` (REQ-078/S-4): the step the commit will prove, HEAD before it and the tree it will hold. */
  readonly of?: "red" | "green" | "ruling" | "review_red";
  readonly parent?: string;
  readonly tree?: string;
  /** `spec_written`, `architect_written` and `breakdown_written`: the paths copied to the main checkout. */
  readonly files?: readonly string[];
  /** `spec_written`: the lines the writer added to `Notes`. */
  readonly notes?: readonly string[];
  /** `scheduled` and `schedule_ended` (REQ-033): the command started (its argv), how it ended, and the problem codes; `stage` above is the stage it ran. */
  readonly command?: readonly string[];
  readonly exit?: number | null;
  readonly codes?: readonly string[];
  /** `scheduled`: the requests the human's rank was not followed for, and why. */
  readonly deviations?: readonly { readonly request: string; readonly reason: string }[];
}

const KEPT_COPIES = 5;

/** When a copy is made: of what a step finds as it starts, or while it works. Each has five places of its own, so that the tries of an agent never push out the older copy of a person's files. */
export type CopyTime = "start" | "step";

/** The refs of every copy start so: neither branches nor tags, which a push of all of them would send. */
export const COPY_REFS = "refs/fx/discarded/";

/** The refs of the copies of one story start so. Pure. */
export function keptFolder(target: string, time: CopyTime = "start"): string {
  return `${COPY_REFS}${target.replace("/", "-")}${time === "step" ? "-step" : ""}/`;
}

/** The ref of a new copy; its name sorts by time. Pure. */
export function keptRef(target: string, at: string, commit: string, time: CopyTime = "start"): string {
  return `${keptFolder(target, time)}${at.replace(/[-:.]/g, "")}-${commit.slice(0, 12)}`;
}

/** The refs of one folder to delete so that five stay: the oldest, never `made`, the one just written. Pure. */
export function expiredCopies(refs: readonly string[], made: string): string[] {
  return refs.filter((ref) => ref !== made).sort().reverse().slice(KEPT_COPIES - 1);
}

/** The folder of the main checkout for the files git cannot put in the copy `ref`. Pure. */
export function asideFolder(ref: string): string {
  return `.fx/discarded/${ref.slice(COPY_REFS.length)}`;
}

/** The email of the commits that hold a copy. */
export const COPY_EMAIL = "discarded@fx.invalid";

/** The folders on the way to `path`. */
export function foldersOf(path: string): string[] {
  const parts = path.split("/");
  return parts.slice(1).map((_, index) => parts.slice(0, index + 1).join("/"));
}

/**
 * One text for all the names that some disk takes for one, by their case or form: on APFS, lower then upper case misses no
 * pair of characters, while each alone does (`ß` and `SS`, `θ` and `ϴ`). Pure.
 */
export function foldedName(path: string): string {
  return path.normalize("NFD").toLowerCase().toUpperCase().normalize("NFD");
}

/**
 * Says whether a file is at, below or in place of a folder of one of `paths`: git removes it to put that path back. Paths
 * have one character for each byte. Two names that some disk takes for one are one here. Pure.
 */
export function inTheWayOf(paths: readonly string[]): (path: string) => boolean {
  const folded = (path: string): string => foldedName(Buffer.from(path, "latin1").toString("utf8"));
  const back = new Set(paths.map(folded));
  const above = new Set([...back].flatMap(foldersOf));
  return (path) => {
    const name = folded(path);
    return back.has(name) || above.has(name) || foldersOf(name).some((folder) => back.has(folder));
  };
}

/** The reason of a `discard` record, by writer (REQ-025/S-3). */
export const DISCARD_REASONS = {
  interrupted: "leftovers of an interrupted run",
  failedRound: "the review commit of a fix round taken back",
  unprovenGreen: "a green commit that fails the checks of the green step taken back",
  /** The writer adds the paths outside; the record's `paths` are all those of the commit. */
  outsidePaths: "a commit with changes outside the writable paths taken back",
} as const;

export interface VerifyStepInput {
  readonly at: string;
  readonly level: string;
  readonly target: string;
  readonly runId: string;
  readonly stage: string;
  readonly result: "pass" | "fail";
}

/** The `verify` record of one verifier run of a gate (REQ-025/S-3). */
export function verifyStep(input: VerifyStepInput): StepRecord {
  return { at: input.at, level: input.level, target: input.target, step: "verify", run_id: input.runId, stage: input.stage, result: input.result };
}

export function hasStep(records: readonly StepRecord[], target: string, step: StepName): boolean {
  return records.some((record) => record.target === target && record.step === step);
}

/** The records the loop reads: for each target with a `restarted` record, those before its latest one are left out (REQ-034/S-2). Pure. */
export function liveSteps(records: readonly StepRecord[]): StepRecord[] {
  const latest = new Map<string, number>();
  records.forEach((record, index) => {
    if (record.step === "restarted") latest.set(record.target, index);
  });
  return records.filter((record, index) => index >= (latest.get(record.target) ?? 0));
}
