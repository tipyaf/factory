import { rm } from "node:fs/promises";
import { join } from "node:path";
import { appendStep } from "../state/steps.ts";
import { DISCARD_REASONS } from "../story/steps.ts";
import type { Clock } from "./start.ts";
import type { StoryContext } from "./story-context.ts";
import { discardChanges } from "./worktree.ts";

/** Throws away what an interrupted run left in the worktree and logs it as a `discard` record (REQ-004/S-7). */
export async function discardLeftovers(context: StoryContext, clock: Clock): Promise<void> {
  await rm(join(context.names.worktree, ".fx/question.yaml"), { force: true });
  await rm(join(context.names.worktree, ".fx/dispute.yaml"), { force: true });
  await rm(join(context.names.worktree, ".fx/proofs"), { recursive: true, force: true });
  const paths = await discardChanges(context.names.worktree);
  if (paths.length > 0) await appendStep(context.root, { at: clock(), level: context.config.level, target: context.target, step: "discard", paths, reason: DISCARD_REASONS.interrupted });
}
