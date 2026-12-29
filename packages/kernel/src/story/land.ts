import { dirname } from "node:path";
import { stringify } from "yaml";
import { REQUIRED_ITEMS } from "../gate/required-items.ts";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import type { StoryKind } from "../spec/story.ts";
import { isHostTest } from "./host-tests.ts";
import { isUnder } from "./red.ts";
import { attemptSteps, currentReview } from "./review.ts";
import type { DefectKind, StepRecord } from "./steps.ts";

/** One commit of a story branch since the integration branch. */
export interface StoryCommit {
  readonly sha: string;
  readonly subject: string;
  /** Paths the commit changes, relative to the repository. */
  readonly files: readonly string[];
}

export interface CommitOrderInput {
  readonly target: string;
  readonly testDir: string;
  /** Oldest first. */
  readonly commits: readonly StoryCommit[];
  /** `tests` for a test-only story: the red commit alone; default `code`. */
  readonly kind?: StoryKind;
  readonly predictedFiles?: readonly string[];
  /** Review commits of withdrawn rounds, oldest first, none of them a second review commit; default 0. */
  readonly supersededRounds?: number;
}

/** The `review_red` records of the target's current attempt that come before its latest `review_superseded`; 0 without one. Pure. */
export function supersededRounds(steps: readonly StepRecord[], target: string): number {
  const mine = attemptSteps(steps, target);
  const at = mine.map((record) => record.step).lastIndexOf("review_superseded");
  return at < 0 ? 0 : mine.slice(0, at).filter((record) => record.step === "review_red").length;
}

function order(message: string): Problem {
  return problem("COMMIT_ORDER", message, 1);
}

function named(commit: StoryCommit): string {
  return `${commit.sha.slice(0, 7)} "${commit.subject}"`;
}

/** A declaration file is a global script when it has no import or export, so the commit order refuses it in the host folder. */
export const DECLARATION_FILE = /\.d\.(?:[cm]?ts|[^/]*\.[cm]?ts)$/;

const DISPUTE_SUBJECT = /^test\(.*\): dispute \d+$/;

/**
 * One red commit first, touching only tests; no later commit touches tests; a green commit (REQ-004/S-6). Dispute
 * commits touch only tests and come before the green commit, or after the review commit when the developer of the
 * fix round disputed a test (hotfix during REQ-015/S-4). Pure.
 */
export function checkCommitOrder(input: CommitOrderInput): Problem[] {
  const { target, testDir, commits } = input;
  const red = `test(${target}): red`;
  const green = `feat(${target}): green`;
  const [first, ...rest] = commits;
  if (first === undefined) return [order(`${target} has no commit since the integration branch`)];
  const problems: Problem[] = [];
  const testsOnly = input.kind === "tests";
  const component = dirname(testDir);
  const srcDir = `${component}/src`;
  const allowed = (path: string): boolean => isUnder(path, testDir) || (testsOnly && !isUnder(path, srcDir) && (input.predictedFiles ?? []).includes(path));
  if (first.subject !== red) problems.push(order(`${named(first)} comes first; the first commit must be "${red}"`));
  else for (const file of first.files.filter((path) => !allowed(path))) problems.push(order(`${named(first)} changes ${file}, outside ${testDir}/`));
  if (testsOnly) {
    for (const commit of rest) problems.push(order(`${named(commit)} follows the red commit; a test-only story holds the red commit alone`));
    return problems;
  }
  const review = `test(${target}): review`;
  const reviewFix = `feat(${target}): review fix`;
  let afterGreen = false;
  let reviews = 0;
  for (const commit of rest) {
    if (commit.subject === review) {
      if (!afterGreen) problems.push(order(`${named(commit)} comes before the green commit`));
      else if (reviews > (input.supersededRounds ?? 0)) problems.push(order(`${named(commit)} is a second review commit`));
      else for (const file of commit.files.filter((path) => !isUnder(path, testDir))) problems.push(order(`${named(commit)} changes ${file}, outside ${testDir}/`));
      reviews += 1;
      continue;
    }
    if (commit.subject === reviewFix) {
      const tests = commit.files.filter((path) => isUnder(path, testDir));
      if (tests.length > 0) problems.push(order(`${named(commit)} changes ${tests.join(", ")}; a review fix changes no test`));
      continue;
    }
    if (DISPUTE_SUBJECT.test(commit.subject) && commit.subject.startsWith(`test(${target}): dispute `)) {
      if (afterGreen && reviews === 0) problems.push(order(`${named(commit)} comes after a green commit`));
      else for (const file of commit.files.filter((path) => !isUnder(path, testDir))) problems.push(order(`${named(commit)} changes ${file}, outside ${testDir}/`));
      continue;
    }
    const hostOnly = commit.files.length > 0 && commit.files.every((path) => isHostTest(path, component) && !DECLARATION_FILE.test(path));
    if (hostOnly && commit.subject !== red && commit.subject !== green) continue;
    if (commit.subject === green) afterGreen = true;
    if (commit.subject === red) problems.push(order(`${named(commit)} is a second red commit`));
    for (const file of commit.files.filter((path) => isUnder(path, testDir))) problems.push(order(`${named(commit)} changes ${file} after the red commit`));
  }
  if (!commits.some((commit) => commit.subject === green)) problems.push(order(`${target} has no green commit "${green}"`));
  return problems;
}

/** The result of one `build` checklist item: covered, or missing with the reason. */
export type BuildItem = { readonly id: string; readonly reason?: string; /** Anchor of a covered item, instead of the story file. */ readonly anchor?: string };

/** The `build` checklist the landing writes from its own checks, every item anchored to the story file. Pure. */
export function buildChecklist(target: string, storyPath: string, results: readonly BuildItem[]): string {
  const items = REQUIRED_ITEMS.build.map((id) => {
    const reason = results.find((item) => item.id === id)?.reason ?? "not checked";
    const covered = results.find((item) => item.id === id && item.reason === undefined);
    return covered !== undefined ? { id, state: "covered", anchor: covered.anchor ?? storyPath } : { id, state: "missing", reason };
  });
  return stringify({ format: 1, stage: "build", target, items });
}

const STATE_DIR = ".factory/state/";

/** The state records and the target's `build` checklist the landing commits, from the files that exist (REQ-006/S-6). Pure. */
export function stateCommitFiles(target: string, existing: readonly string[]): string[] {
  const records = existing.filter((path) => path.startsWith(STATE_DIR) && !path.slice(STATE_DIR.length).includes("/") && path.endsWith(".jsonl")).sort();
  const [request = "", story = ""] = target.split("/");
  const checklist = `.factory/requests/${request}/checklists/build-${story}.yaml`;
  return existing.includes(checklist) ? [...records, checklist] : records;
}

export interface BranchInput {
  /** The story branch's full ref. */
  readonly branch: string;
  /** What `git symbolic-ref -q HEAD` printed in the worktree; undefined when `HEAD` is detached. */
  readonly headRef: string | undefined;
  /** Whether the tip the step started from is an ancestor of `HEAD` or equal to it; true when there is no such tip. */
  readonly ancestor?: boolean;
}

function moved(message: string): Problem {
  return problem("STORY_BRANCH_MOVED", message, 1);
}

/** The problem when the worktree's `HEAD` is not on the story branch holding the commits it held before the step. Pure. */
export function branchProblems(input: BranchInput): Problem[] {
  const name = input.branch.replace(/^refs\/heads\//, "");
  if (input.headRef === undefined) return [moved(`HEAD is detached; the story branch ${name} is not checked out`)];
  if (input.headRef !== input.branch) return [moved(`HEAD is on ${input.headRef}; the story branch is ${name}`)];
  if (input.ancestor === false) return [moved(`the story branch ${name} no longer holds the commits it held before the step`)];
  return [];
}

/** The problem that names the tag holding the tip the story branch had before a run. Pure. */
export function keptTipProblem(tag: string, tip: string): Problem {
  return moved(`the tip ${tip.slice(0, 7)} the story branch had before the run is kept in the tag ${tag}`);
}

/** The problem when no tag could be made for the tip the story branch had before a run. Pure. */
export function unkeptTipProblem(tip: string, reason: string): Problem {
  return moved(`the tip ${tip} the story branch had before the run could not be tagged: ${reason}`);
}

/** One problem when the records say a fix round wrote tests but no commit of the story branch holds them. Pure. */
export function roundCommitProblems(steps: readonly StepRecord[], target: string, subjects: readonly string[]): Problem[] {
  const mine = attemptSteps(steps, target);
  const review = currentReview(steps, target);
  if (review === undefined || !mine.slice(mine.lastIndexOf(review) + 1).some((record) => record.step === "review_red")) return [];
  const subject = `test(${target}): review`;
  return subjects.includes(subject) ? [] : [moved(`the round's commit "${subject}" is not on the story branch fx/${target}`)];
}

export interface CheckedTip {
  readonly storyBranch: string;
  /** The commit that was checked. */
  readonly checked: string;
  readonly branchTip: string;
  readonly head: string;
}

/** The problem when the story branch or the worktree's `HEAD` left the commit that was checked. Pure. */
export function checkedTipProblems({ storyBranch, checked, branchTip, head }: CheckedTip): Problem[] {
  if (branchTip === checked && head === checked) return [];
  return [moved(`the story branch ${storyBranch} is no longer at ${checked.slice(0, 7)}, the commit that was checked`)];
}

export interface LandRefusal {
  /** The problems of the branch checks and of the paths of the commits. */
  readonly branch?: readonly Problem[];
  readonly order?: readonly Problem[];
  readonly integrity?: readonly Problem[];
  /** The commits made outside the loop, behind a failed check or a secret. */
  readonly outsideLoop?: readonly Problem[];
}

/** The kind of the defect a refused landing records; undefined when it records none. Pure. */
export function landDefectKind({ branch = [], order = [], integrity = [], outsideLoop = [] }: LandRefusal): DefectKind | undefined {
  const tests = integrity.filter((item) => item.code !== "RED_MISSING");
  if (branch.length > 0 || order.length > 0) return "branch_moved";
  if (tests.length > 0) return "test_tampering";
  return outsideLoop.length > 0 ? "branch_moved" : undefined;
}
