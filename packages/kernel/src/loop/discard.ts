import { gitOk } from "../git/git.ts";
import { appendStep } from "../state/steps.ts";
import { DISCARD_REASONS } from "../story/steps.ts";
import { clearHandoff } from "./inside.ts";
import type { Clock } from "./start.ts";
import type { StoryContext } from "./story-context.ts";
import { discardChanges } from "./worktree.ts";

/** Throws away what an interrupted run left in the worktree and logs it as a `discard` record (REQ-004/S-7). */
export async function discardLeftovers(context: StoryContext, clock: Clock): Promise<void> {
  for (const path of [".fx/question.yaml", ".fx/dispute.yaml", ".fx/story.diff", ".fx/proofs"]) await clearHandoff(context.names.worktree, path);
  const paths = await discardChanges(context.names.worktree);
  if (paths.length > 0) await appendStep(context.root, { at: clock(), level: context.config.level, target: context.target, step: "discard", paths, reason: DISCARD_REASONS.interrupted });
}

/** Takes the last commit of the story branch back, with a `discard` record of its paths, so no stray commit lands. */
export async function takeBackCommit(context: StoryContext, clock: Clock, paths: readonly string[], reason: string): Promise<void> {
  await gitOk(["reset", "--hard", "--quiet", "HEAD~1"], context.names.worktree);
  await discardChanges(context.names.worktree);
  await appendStep(context.root, { at: clock(), level: context.config.level, target: context.target, step: "discard", paths, reason });
}
