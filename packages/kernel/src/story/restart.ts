import { checkCause, MIN_REASON_LENGTH } from "../gate/override.ts";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import type { Actor, GateRecord, OverrideCause, OverrideRecord } from "../state/records.ts";
import { openDefect } from "./run.ts";
import type { DefectKind, StepRecord } from "./steps.ts";

export interface RestartInput {
  readonly steps: readonly StepRecord[];
  readonly overrides: readonly OverrideRecord[];
  readonly target: string;
  readonly reason: string;
  readonly cause: string;
  readonly by: string;
  readonly level: string;
  readonly at: string;
  /** The story branch's tip; `undefined` when the branch does not exist. */
  readonly storyTip: string | undefined;
  readonly integrationTip: string;
  /** Whether `integrationTip` is an ancestor of `storyTip`. */
  readonly integrationInStory: boolean;
  /** The paths changed in the story's worktree. */
  readonly uncommitted: readonly string[];
  /** The other worktrees that hold the story branch. */
  readonly checkedOutElsewhere: readonly string[];
  /** What the backup tag points at, `undefined` when it does not exist. */
  readonly tagAt: string | undefined;
  readonly spent: number;
  readonly cap: number | null;
  readonly actor?: Actor;
  /** The path of the story's worktree. */
  readonly worktree?: string;
  /** The commit of the worktree's `HEAD` when it is on no branch and not in the story tip, with what its backup tag points at. */
  readonly detached?: { readonly commit: string; readonly tagAt: string | undefined };
}

export type RestartPlan =
  | { readonly ok: false; readonly problems: readonly Problem[] }
  | { readonly ok: true; readonly tag: string; readonly headTag?: string; readonly resume: true }
  | { readonly ok: true; readonly tag: string; readonly headTag?: string; readonly resume?: false; readonly step: StepRecord; readonly override: OverrideRecord; readonly gate: GateRecord };

/** The name of the tag that keeps the story tip aside. */
export function backupTag(target: string, tip: string): string {
  return `backup/${target.replace("/", "-")}-${tip.slice(0, 7)}`;
}

/** The backup tag of `tip`, numbered when its name is taken by something else; `tags` maps each tag to its object. Pure. */
export function keptTagName(target: string, tip: string, tags: ReadonlyMap<string, string>): string {
  const base = backupTag(target, tip);
  let name = base;
  for (let n = 2; (tags.get(name) ?? tip) !== tip; n += 1) name = `${base}-${String(n)}`;
  return name;
}

/** The defects that only a restart or a commit on the integration branch ends. */
const RESTART_KINDS: ReadonlySet<DefectKind> = new Set<DefectKind>(["branch_moved", "test_tampering"]);

function endedByRestart(kind: DefectKind | undefined): boolean {
  return kind !== undefined && RESTART_KINDS.has(kind);
}

/** How a person drops or keeps what blocks a story. Pure. */
export function restartWays(target: string, integrationBranch: string): string {
  return `to drop this attempt, run fx story restart ${target} --reason "<text>" --cause <code|test|spec|environment|kernel> (the old tip stays in a backup tag); to keep a commit, put it on ${integrationBranch} first, then run that command`;
}

/** What ends a message about a defect of this kind: `; ` and the two ways, or nothing. Pure. */
export function restartSuffix(kind: DefectKind | undefined, target: string, integrationBranch: string): string {
  return endedByRestart(kind) ? `; ${restartWays(target, integrationBranch)}` : "";
}

/** The problems as a command prints them when it records a defect of this kind. Pure. */
export function withRestartWays(problems: readonly Problem[], kind: DefectKind, target: string, integrationBranch: string): Problem[] {
  const suffix = restartSuffix(kind, target, integrationBranch);
  return problems.map((item) => ({ ...item, message: `${item.message}${suffix}` }));
}

export interface Worktree {
  readonly path: string;
  readonly head: string | undefined;
  /** `undefined` when the `HEAD` is detached. */
  readonly branch: string | undefined;
}

/** The worktrees of `git worktree list --porcelain`. Pure. */
export function parseWorktrees(porcelain: string): Worktree[] {
  return porcelain
    .split("\n\n")
    .map((block) => {
      const lines = block.split("\n");
      const value = (key: string): string | undefined => lines.find((line) => line.startsWith(`${key} `))?.slice(key.length + 1);
      return { path: value("worktree"), head: value("HEAD"), branch: value("branch") };
    })
    .filter((entry): entry is Worktree => entry.path !== undefined && entry.path !== "");
}

/** The paths of `git status --porcelain` output. Pure. */
export function changedPaths(porcelain: string): string[] {
  return porcelain
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => line.slice(3));
}

/** Every reason to refuse the restart. A cut restart is not judged again on what its records already hold. */
function refusals(input: RestartInput, resume: boolean, blocked: boolean): Problem[] {
  const { target, storyTip, detached } = input;
  const problems: Problem[] = [];
  if (input.steps.some((record) => record.target === target && record.step === "landed")) {
    problems.push(problem("STORY_LANDED", `${target} has landed; correct it with fx story correct`, 1));
  }
  if (storyTip === undefined) problems.push(problem("STORY_NOT_STARTED", `${target} has no story branch`, 1));
  if (input.checkedOutElsewhere.length > 0) {
    problems.push(problem("STORY_CHECKED_OUT", `the story branch of ${target} is checked out in ${input.checkedOutElsewhere.join(", ")}`, 1));
  }
  if (input.uncommitted.length > 0) {
    const clear = `keep what you need, then clear them with git reset --hard and git clean -fd in ${input.worktree ?? "the story's worktree"}`;
    problems.push(problem("STORY_UNCOMMITTED", `the worktree of ${target} has uncommitted changes: ${input.uncommitted.join(", ")}; ${clear}`, 1));
  }
  if (!resume) problems.push(...newRestartRefusals(input, blocked));
  if (storyTip !== undefined) problems.push(...movedTag(backupTag(target, storyTip), input.tagAt, storyTip, "the story tip"));
  if (detached !== undefined) problems.push(...movedTag(headTagOf(target, detached.commit), detached.tagAt, detached.commit, "the detached HEAD of the worktree"));
  return problems;
}

function newRestartRefusals(input: RestartInput, blocked: boolean): Problem[] {
  const { target } = input;
  const problems: Problem[] = [];
  if (input.reason.trim().length < MIN_REASON_LENGTH) problems.push(problem("OVERRIDE_REASON", `the reason must have at least ${String(MIN_REASON_LENGTH)} characters`, 1));
  const badCause = checkCause(input.cause);
  if (badCause !== undefined) problems.push(badCause);
  if (input.integrationInStory && !blocked) problems.push(problem("RESTART_NOTHING", `the integration tip is already in the story branch of ${target}; fx story retry does the same`, 1));
  if (input.cap !== null && input.spent >= input.cap) {
    problems.push(problem("COST_CAP_REACHED", `${target} has spent ${String(input.spent)} USD of its ${String(input.cap)} USD cap; raise cost_caps.story in .factory/project.yaml before restarting`, 1));
  }
  return problems;
}

function movedTag(tag: string, tagAt: string | undefined, commit: string, what: string): Problem[] {
  return tagAt === undefined || tagAt === commit ? [] : [problem("RESTART_GIT_FAILED", `the tag ${tag} points at ${tagAt}, not at ${what}`, 1)];
}

function headTagOf(target: string, commit: string): string {
  return `${backupTag(target, commit)}-head`;
}

/** The tag and the three records of a restart, or why it is refused; a restart whose records exist resumes (REQ-034/S-2). Pure. */
export function planRestart(input: RestartInput): RestartPlan {
  const { at, level, target, by, storyTip, steps, actor } = input;
  const reason = input.reason.trim();
  const tag = storyTip === undefined ? undefined : backupTag(target, storyTip);
  // a cut restart is the story's last record: a later attempt can stand at the same tip
  const last = steps.findLast((record) => record.target === target);
  const resume = storyTip !== undefined && last?.step === "restarted" && last.from === storyTip;
  const headTag = input.detached === undefined ? undefined : headTagOf(target, input.detached.commit);
  const defect = openDefect(steps, input.overrides, target);
  const blocked = endedByRestart(defect?.kind);
  const problems = refusals(input, resume, blocked);
  if (problems.length > 0 || storyTip === undefined || tag === undefined) return { ok: false, problems };
  const head = headTag === undefined ? {} : { headTag };
  if (resume) return { ok: true, tag, ...head, resume: true };
  const cause = input.cause as OverrideCause;
  return {
    ok: true,
    tag,
    ...head,
    step: { at, level, target, step: "restarted", reason, cause, from: storyTip, integration: input.integrationTip, backup: tag },
    override: { at, level, stage: "build", target, by, reason, previous_result: "fail", cause, ...(actor === undefined ? {} : { actor }), ...(blocked ? { problems: defect?.problems ?? [] } : {}) },
    gate: { at, level, stage: "build", target, result: "fail", problems: defect?.problems ?? [], fingerprints: {}, overridden: true },
  };
}
