import { gitOk } from "../git/git.ts";
import { appendStep } from "../state/steps.ts";
import type { TestTitle } from "../story/adopt.ts";
import type { Clock } from "./start.ts";
import type { StoryContext } from "./story-context.ts";

export interface CommittingFields {
  readonly of: "red" | "green" | "ruling" | "review_red";
  readonly story?: string;
  readonly n?: number;
  readonly changedTests?: readonly TestTitle[];
  readonly supportChanged?: readonly string[];
  /** Of a green commit: the impacted tests skipped in the run that passed, for an adoption that runs no check. */
  readonly skipped?: readonly string[];
}

/** Records the commit that follows, then makes it: the record is the proof that the kernel made it (REQ-078/S-4). */
export async function commitRecorded(context: StoryContext, clock: Clock, message: string, fields: CommittingFields, folder?: string): Promise<void> {
  const worktree = context.names.worktree;
  // What is staged outside the folder must not be in the tree; inside, a forced add of an ignored file must stay.
  if (folder !== undefined) await gitOk(["reset", "--quiet", "--", `:(exclude)${folder}`], worktree);
  await gitOk(["add", "-A", ...(folder === undefined ? [] : ["--", folder])], worktree);
  const parent = await gitOk(["rev-parse", "HEAD"], worktree);
  const tree = await gitOk(["write-tree"], worktree);
  await appendStep(context.root, { at: clock(), level: context.config.level, target: context.target, step: "committing", ...fields, parent, tree });
  await gitOk(["commit", "--quiet", "--no-verify", "-m", message], worktree);
}
