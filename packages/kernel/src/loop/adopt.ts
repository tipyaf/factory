import { branchExists, git, gitOk } from "../git/git.ts";
import { appendStep, readSteps } from "../state/steps.ts";
import type { Problem } from "../spec/read.ts";
import { adoptions, adoptionSpan, committingRecord, outsideDeveloperPaths, strayProblems, unlistedRed, unrecordedProblem, type Adoption, type AdoptionSpan, type CommitIdentity, type KernelCommit, type StrayCommit } from "../story/adopt.ts";
import { testsFingerprint } from "../story/integrity.ts";
import { pathsOutsideWritable } from "../story/spec-stage.ts";
import { skippedField, skippedOf } from "../story/green.ts";
import { DISCARD_REASONS, type StepRecord, type TestsRecord } from "../story/steps.ts";
import { discardLeftovers, takeBackCommit } from "./discard.ts";
import { roundHolds } from "./fix.ts";
import { checkIntegrity, checkStoryBranch, committedTests, restoreTests } from "./integrity.ts";
import { runChecks } from "./green.ts";
import { isAbandoned } from "./land.ts";
import { startStory, type Clock } from "./start.ts";
import type { StoryContext } from "./story-context.ts";
import { judgedCommits, pathRights, pathsOf, storyRange } from "./story-paths.ts";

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
 * The skipped impacted tests when the checks of the green step pass on a commit that nothing shows the kernel made;
 * undefined when they do not. When they fail it is taken back: left there, the run would skip the green step, pay a
 * review, and `land` would refuse the story for ever.
 */
async function greenHolds(context: StoryContext, clock: Clock, commit: string): Promise<readonly string[] | undefined> {
  if (!(await checkedOut(context, clock, commit))) return undefined;
  if ((await checkIntegrity(context)).length === 0) {
    const checks = await runChecks(context);
    if (checks.every((check) => check.ok)) return skippedOf(checks);
  }
  const paths = (await gitOk(["diff-tree", "--no-commit-id", "--name-only", "--no-renames", "-r", commit], context.names.worktree)).split("\n").filter((path) => path !== "");
  await takeBackCommit(context, clock, paths, DISCARD_REASONS.unprovenGreen);
  return undefined;
}

/** The commits of the span, merges too, that change something outside the paths of the step's agent, oldest first. */
async function strayCommits(context: StoryContext, step: Adoption["step"], span: AdoptionSpan): Promise<StrayCommit[]> {
  const { names, componentPath } = context;
  const rights = pathRights(context);
  const testAuthor = [`${componentPath}/test/**`, ...(step === "red" ? rights.red : [])];
  const until = span.before === undefined ? `refs/heads/${names.storyBranch}` : `${span.before}~1`;
  const range = [...(await storyRange(context, until)), ...(span.after === undefined ? [] : [`^${span.after}`])];
  return (await judgedCommits(context, range)).flatMap(({ commit, subject, paths }) => {
    const outside = step === "green" ? outsideDeveloperPaths(paths, rights) : pathsOutsideWritable(paths, testAuthor);
    return outside.length > 0 ? [{ commit, subject, outside }] : [];
  });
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

/** The parent and tree of a commit; undefined for a merge, which the kernel never records. */
async function identityOf(root: string, commit: string): Promise<CommitIdentity | undefined> {
  const [parents = "", tree = ""] = (await git(["log", "-1", "--format=%P%n%T", commit], root)).stdout.split("\n");
  return parents === "" || parents.includes(" ") ? undefined : { parent: parents, tree };
}

/**
 * The record of one adoption; undefined when the commit does not prove it, "unrecorded" when only the kernel's
 * `committing` record could, and there is none. A green without it is proven by checks run on the tip: under another
 * commit it is "unrecorded" too, never passed over.
 */
async function recordOf(context: StoryContext, clock: Clock, adoption: Adoption, made: StepRecord | undefined): Promise<StepRecord | "unrecorded" | undefined> {
  const { target, config } = context;
  const { commit } = adoption;
  const base = { level: config.level, target };
  if (adoption.step === "green") {
    if (made === undefined && (await gitOk(["rev-parse", `refs/heads/${context.names.storyBranch}`], context.root)) !== commit) return "unrecorded";
    const skipped = made === undefined ? await greenHolds(context, clock, commit) : (made.skipped ?? []);
    return skipped === undefined ? undefined : { at: clock(), ...base, step: "green", ...skippedField(skipped) };
  }
  // A round without its record is left to the fix step, which takes it back.
  if (adoption.step === "review_red" && (made === undefined || !((await checkedOut(context, clock, commit)) && (await roundHolds(context, clock, commit))))) return undefined;
  if (made === undefined) return "unrecorded";
  const files = await committedTests(context, commit);
  if (files === undefined) return undefined;
  const tests: TestsRecord = { fingerprint: testsFingerprint(files), commit };
  const { story, n, changedTests, supportChanged } = made;
  if (adoption.step === "red") return story === undefined ? "unrecorded" : { at: clock(), ...base, step: "red", tests, story };
  if (adoption.step === "review_red") {
    return { at: clock(), ...base, step: "review_red", tests, ...(changedTests === undefined ? {} : { changedTests }), ...(supportChanged === undefined ? {} : { supportChanged }) };
  }
  const reason = `adopted from ${commit.slice(0, 7)}: the dispute commit holds the accepted change`;
  return n === undefined ? "unrecorded" : { at: clock(), ...base, step: "ruling", n, verdict: "accepted", reason, tests };
}

export interface Adopted {
  /** With the skipped impacted tests of an adopted green, as its record names them. */
  readonly adopted: readonly (Adoption & { readonly skipped?: readonly string[] })[];
  /** The commits that only a person can judge; nothing after them was adopted. */
  readonly moved: readonly Problem[];
}

/** Writes the records that the kernel's own commits prove and that are missing; no agent runs (REQ-074/S-1). */
export async function adoptCommits(context: StoryContext, clock: Clock): Promise<Adopted> {
  const { root, target, names } = context;
  if (!(await branchExists(root, names.storyBranch)) || !(await branchExists(root, names.integrationBranch))) return { adopted: [], moved: [] };
  const commits: KernelCommit[] = [];
  const merges: KernelCommit[] = [];
  const range = await storyRange(context, `refs/heads/${names.storyBranch}`);
  for (const sha of (await gitOk(["rev-list", "--reverse", ...range], root)).split("\n").filter((line) => line !== "")) {
    if (await isAbandoned(context, sha)) continue;
    // `%s` is the subject as `planRun` reads it: the two must find the same red commit.
    const [parents = "", ...message] = (await git(["log", "-1", "--format=%P%n%s%n%n%b", sha], root)).stdout.split("\n");
    (parents.includes(" ") ? merges : commits).push({ commit: sha, message: message.join("\n") });
  }
  const adopted: Adopted["adopted"][number][] = [];
  const input = { commits, steps: await readSteps(root), target };
  const red = unlistedRed(input, merges);
  if (red !== undefined) return { adopted, moved: [unrecordedProblem(target, red, "red")] };
  for (const adoption of adoptions(input)) {
    const moved = await refusedForPaths(context, clock, adoption, adoptionSpan(input, adoption));
    if (moved !== undefined) return { adopted, moved };
    const identity = await identityOf(root, adoption.commit);
    const made = identity === undefined ? undefined : committingRecord(input.steps, target, adoption, identity);
    const record = await recordOf(context, clock, adoption, made);
    if (record === "unrecorded") {
      const message = commits.find((item) => item.commit === adoption.commit)?.message ?? "";
      return { adopted, moved: [unrecordedProblem(target, { commit: adoption.commit, message }, adoption.step)] };
    }
    if (record === undefined) continue;
    await appendStep(root, record);
    adopted.push({ ...adoption, ...skippedField(record.skipped) });
  }
  return { adopted, moved: [] };
}
