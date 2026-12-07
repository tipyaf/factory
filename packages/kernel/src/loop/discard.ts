import { appendStep } from "../state/steps.ts";
import type { Clock } from "./start.ts";
import type { StoryContext } from "./story-context.ts";
import { discardChanges } from "./worktree.ts";

/** Throws away what an interrupted run left in the worktree and logs it as a `discard` record (REQ-004/S-7). */
export async function discardLeftovers(context: StoryContext, clock: Clock): Promise<void> {
  const paths = await discardChanges(context.names.worktree);
  if (paths.length > 0) await appendStep(context.root, { at: clock(), level: context.config.level, target: context.target, step: "discard", paths });
}
