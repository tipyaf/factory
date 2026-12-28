import { branchExists, git, gitOk } from "../git/git.ts";
import { appendStep, readSteps } from "../state/steps.ts";
import type { Problem } from "../spec/read.ts";
import { adoptions, adoptionSpan, kernelMade, strayProblems, type Adoption, type AdoptionSpan, type KernelCommit, type StrayCommit } from "../story/adopt.ts";
import { testsFingerprint } from "../story/integrity.ts";
import { pathsOutsideWritable } from "../story/spec-stage.ts";
import { DISCARD_REASONS, type StepRecord, type TestsRecord } from "../story/steps.ts";
import { discardLeftovers, takeBackCommit } from "./discard.ts";
import { roundHolds } from "./fix.ts";
import { checkIntegrity, checkStoryBranch, committedTests, restoreTests } from "./integrity.ts";
import { developerWritablePaths, runChecks } from "./green.ts";
import { isAbandoned, storyCommits } from "./land.ts";
import { redWritableFiles } from "./red.ts";
import { startStory, type Clock } from "./start.ts";
import type { StoryContext } from "./story-context.ts";

/** Puts the worktree on the commit, clean, for its checks to be done again; false when its tip is another commit. */
async function checkedOut(context: StoryContext, clock: Clock, commit: string): Promise<boolean> {
  const worktree = context.names.worktree;
  if (!(await startStory(context, clock)).ok) return false;
  if ((await checkStoryBranch(context)).length > 0 || (await gitOk(["rev-parse", "HEAD"], worktree)) !== commit) return false;
  await discardLeftovers(context, clock);
  await restoreTests(context);
  return true;
}

/**
 * Whether the checks of the green step pass on a commit that nothing shows the kernel made. When they fail it is taken
 * back: left there, the run would skip the green step, pay a review, and `land` would refuse the story for ever.
 */
async function greenHolds(context: StoryContext, clock: Clock, commit: string): Promise<boolean> {
  if (!(await checkedOut(context, clock, commit))) return false;
  if ((await checkIntegrity(context)).length === 0 && (await runChecks(context)).every((check) => check.ok)) return true;
  const paths = (await gitOk(["diff-tree", "--no-commit-id", "--name-only", "--no-renames", "-r", commit], context.names.worktree)).split("\n").filter((path) => path !== "");
  await takeBackCommit(context, clock, paths, DISCARD_REASONS.unprovenGreen);
  return false;
}

/** The paths a commit changes; for a merge, those that differ from the automatic merge. */
async function pathsOf(context: StoryContext, commit: string): Promise<string[]> {
  const options = ["--format=", "--name-only", "--no-renames", "--remerge-diff", "--root", "--ignore-submodules=none", "-z"];
  const shown = await git(["log", "-1", ...options, commit], context.root);
  if (shown.code !== 0) throw new Error(`commit ${commit} of ${context.target} cannot be read: ${shown.stderr.trim()}`);
  return shown.stdout.split("\0").filter((path) => path !== "");
}

/** The commits of the span, merges too, that change something outside the paths of the step's agent, oldest first. */
async function strayCommits(context: StoryContext, step: Adoption["step"], span: AdoptionSpan): Promise<StrayCommit[]> {
  const { root, names, componentPath } = context;
  const writable = step === "green" ? developerWritablePaths(context) : [`${componentPath}/test/**`, ...(step === "red" ? redWritableFiles(context) : [])];
  const until = span.before === undefined ? `refs/heads/${names.storyBranch}` : `${span.before}~1`;
  const range = [until, `^refs/heads/${names.integrationBranch}`, ...(span.after === undefined ? [] : [`^${span.after}`])];
  const strays: StrayCommit[] = [];
  for (const commit of (await gitOk(["rev-list", "--reverse", ...range], root)).split("\n").filter((sha) => sha !== "")) {
    const outside = pathsOutsideWritable(await pathsOf(context, commit), writable);
    if (outside.length > 0) strays.push({ commit, subject: await gitOk(["log", "-1", "--format=%s", commit], root), outside });
  }
  return strays;
}

/**
 * Undefined when the commits since the last proven one stay inside the writable paths, whoever made them: the kernel
 * commits nothing outside, and an agent can write the `Fx-Record` line too. Else nothing is adopted and no check runs
 * their code. The adopted commit alone, at the tip, is taken back; another commit may be a person's, so the branch stays
 * as it is and the problems say what to judge.
 */
async function refusedForPaths(context: StoryContext, clock: Clock, adoption: Adoption, span: AdoptionSpan): Promise<Problem[] | undefined> {
  const strays = await strayCommits(context, adoption.step, span);
  const [stray] = strays;
  if (stray === undefined) return undefined;
  const tip = await gitOk(["rev-parse", `refs/heads/${context.names.storyBranch}`], context.root);
  if (strays.length > 1 || stray.commit !== adoption.commit || tip !== adoption.commit) return strayProblems(context.target, adoption.step, strays);
  if (await checkedOut(context, clock, tip)) {
    await takeBackCommit(context, clock, await pathsOf(context, tip), `${DISCARD_REASONS.outsidePaths}: ${stray.outside.join(", ")}`);
  }
  return [];
}

/** The record of one adoption; undefined when the commit does not prove it. */
async function recordOf(context: StoryContext, clock: Clock, adoption: Adoption, message: string): Promise<StepRecord | undefined> {
  const { target, config } = context;
  const { commit } = adoption;
  const base = { level: config.level, target };
  if (adoption.step === "green") {
    return kernelMade(message) || (await greenHolds(context, clock, commit)) ? { at: clock(), ...base, step: "green" } : undefined;
  }
  if (adoption.step === "review_red" && !((await checkedOut(context, clock, commit)) && (await roundHolds(context, commit)))) return undefined;
  const files = await committedTests(context, commit);
  if (files === undefined) return undefined;
  const tests: TestsRecord = { fingerprint: testsFingerprint(files), commit };
  if (adoption.step === "red") return { at: clock(), ...base, step: "red", tests, story: adoption.facts.story };
  if (adoption.step === "review_red") return { at: clock(), ...base, step: "review_red", tests, ...adoption.facts };
  const reason = `adopted from ${commit.slice(0, 7)}: the dispute commit holds the accepted change`;
  return { at: clock(), ...base, step: "ruling", n: adoption.facts.n, verdict: "accepted", reason, tests };
}

export interface Adopted {
  readonly adopted: readonly Adoption[];
  /** The commits that only a person can judge; nothing after them was adopted. */
  readonly moved: readonly Problem[];
}

/** Writes the records that the kernel's own commits prove and that are missing; no agent runs (REQ-074/S-1). */
export async function adoptCommits(context: StoryContext, clock: Clock): Promise<Adopted> {
  const { root, target, names } = context;
  if (!(await branchExists(root, names.storyBranch)) || !(await branchExists(root, names.integrationBranch))) return { adopted: [], moved: [] };
  const commits: KernelCommit[] = [];
  for (const { sha } of await storyCommits(context)) {
    if (await isAbandoned(context, sha)) continue;
    commits.push({ commit: sha, message: (await git(["log", "-1", "--format=%B", sha], root)).stdout });
  }
  const adopted: Adoption[] = [];
  const input = { commits, steps: await readSteps(root), target };
  for (const adoption of adoptions(input)) {
    const moved = await refusedForPaths(context, clock, adoption, adoptionSpan(input, adoption));
    if (moved !== undefined) return { adopted, moved };
    const message = commits.find((item) => item.commit === adoption.commit)?.message ?? "";
    const record = await recordOf(context, clock, adoption, message);
    if (record === undefined) continue;
    await appendStep(root, record);
    adopted.push(adoption);
  }
  return { adopted, moved: [] };
}
