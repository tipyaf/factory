import { branchExists, git, gitOk } from "../git/git.ts";
import { appendStep, readSteps } from "../state/steps.ts";
import { adoptions, kernelMade, type Adoption, type KernelCommit } from "../story/adopt.ts";
import { testsFingerprint } from "../story/integrity.ts";
import { DISCARD_REASONS, type StepRecord, type TestsRecord } from "../story/steps.ts";
import { discardLeftovers, takeBackCommit } from "./discard.ts";
import { roundHolds } from "./fix.ts";
import { checkIntegrity, checkStoryBranch, committedTests, restoreTests } from "./integrity.ts";
import { runChecks } from "./green.ts";
import { isAbandoned, storyCommits } from "./land.ts";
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

/** Writes the records that the kernel's own commits prove and that are missing; no agent runs (REQ-074/S-1). */
export async function adoptCommits(context: StoryContext, clock: Clock): Promise<Adoption[]> {
  const { root, target, names } = context;
  if (!(await branchExists(root, names.storyBranch)) || !(await branchExists(root, names.integrationBranch))) return [];
  const commits: KernelCommit[] = [];
  for (const { sha } of await storyCommits(context)) {
    if (await isAbandoned(context, sha)) continue;
    commits.push({ commit: sha, message: (await git(["log", "-1", "--format=%B", sha], root)).stdout });
  }
  const adopted: Adoption[] = [];
  for (const adoption of adoptions({ commits, steps: await readSteps(root), target })) {
    const message = commits.find((item) => item.commit === adoption.commit)?.message ?? "";
    const record = await recordOf(context, clock, adoption, message);
    if (record === undefined) continue;
    await appendStep(root, record);
    adopted.push(adoption);
  }
  return adopted;
}
