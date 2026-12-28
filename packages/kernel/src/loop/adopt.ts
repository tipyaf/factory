import { branchExists, git, gitOk } from "../git/git.ts";
import { appendStep, readSteps } from "../state/steps.ts";
import { adoptions, type Adoption, type KernelCommit } from "../story/adopt.ts";
import { testsFingerprint } from "../story/integrity.ts";
import type { StepRecord, TestsRecord } from "../story/steps.ts";
import { discardLeftovers } from "./discard.ts";
import { roundHolds } from "./fix.ts";
import { checkStoryBranch, committedTests, restoreTests } from "./integrity.ts";
import { storyCommits } from "./land.ts";
import { startStory, type Clock } from "./start.ts";
import type { StoryContext } from "./story-context.ts";

/** Whether the round of an unrecorded review commit holds on the worktree at that commit. */
async function reviewHolds(context: StoryContext, clock: Clock, commit: string): Promise<boolean> {
  const worktree = context.names.worktree;
  if (!(await startStory(context, clock)).ok) return false;
  if ((await checkStoryBranch(context)).length > 0 || (await gitOk(["rev-parse", "HEAD"], worktree)) !== commit) return false;
  await discardLeftovers(context, clock);
  await restoreTests(context);
  return roundHolds(context, commit);
}

/** The record of one adoption; undefined when the commit does not prove it. */
async function recordOf(context: StoryContext, clock: Clock, adoption: Adoption): Promise<StepRecord | undefined> {
  const { target, config } = context;
  const { commit } = adoption;
  const base = { level: config.level, target };
  if (adoption.step === "green") return { at: clock(), ...base, step: "green" };
  if (adoption.step === "review_red" && !(await reviewHolds(context, clock, commit))) return undefined;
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
    commits.push({ commit: sha, message: (await git(["log", "-1", "--format=%B", sha], root)).stdout });
  }
  const adopted: Adoption[] = [];
  for (const adoption of adoptions({ commits, steps: await readSteps(root), target })) {
    const record = await recordOf(context, clock, adoption);
    if (record === undefined) continue;
    await appendStep(root, record);
    adopted.push(adoption);
  }
  return adopted;
}
