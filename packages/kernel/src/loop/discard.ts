import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { git, gitOk } from "../git/git.ts";
import { appendStep } from "../state/steps.ts";
import { DISCARD_REASONS, expiredCopies, keptFolder, keptRef } from "../story/steps.ts";
import { clearHandoff, entriesInside } from "./inside.ts";
import type { Clock } from "./start.ts";
import type { StoryContext } from "./story-context.ts";
import { changedFiles, discardChanges, listed } from "./worktree.ts";

interface Copy {
  readonly ref: string;
  /** Adds the untracked files the copy does not hold yet, those `git clean` would take now, and returns them. */
  complete(): Promise<string[]>;
  remove(): Promise<void>;
}

/**
 * Commits the files of the worktree on a local ref, through an index of its own: the worktree and its index do not
 * change, and no push of branches or tags takes the ref. `add -A` leaves out a file that an ignore rule names, also one
 * staged by hand, which the reset deletes: those are added by name.
 */
async function copyWorktree(context: StoryContext, at: string): Promise<Copy> {
  const worktree = context.names.worktree;
  const scratch = await mkdtemp(join(tmpdir(), "fx-discard-"));
  const env = { GIT_INDEX_FILE: join(scratch, "index") };
  const remove = (): Promise<void> => rm(scratch, { recursive: true, force: true });
  const add = async (paths: readonly string[]): Promise<void> => {
    const entries = await entriesInside(worktree, paths);
    const there = paths.filter((_, index) => entries[index]?.kind === "file" || entries[index]?.kind === "link");
    if (there.length === 0) return;
    const names = join(scratch, "paths");
    await writeFile(names, there.join("\0"));
    await gitOk(["--literal-pathspecs", "add", "-f", `--pathspec-from-file=${names}`, "--pathspec-file-nul"], worktree, env);
  };
  const commit = async (): Promise<string> => {
    const tree = await gitOk(["write-tree"], worktree, env);
    return gitOk(["commit-tree", tree, "-p", "HEAD", "-m", `discarded(${context.target})`], worktree);
  };
  try {
    await gitOk(["read-tree", "HEAD"], worktree, env);
    await gitOk(["add", "-A"], worktree, env);
    await add(await listed(["ls-files", "--cached", "--ignored", "--exclude-standard", "-z"], worktree));
    const made = await commit();
    const ref = keptRef(context.target, at, made);
    await gitOk(["update-ref", ref, made], worktree);
    const complete = async (): Promise<string[]> => {
      const held = new Set(await listed(["ls-files", "--cached", "-z"], worktree, env));
      const missing = (await listed(["ls-files", "--others", "--exclude-standard", "-z"], worktree)).filter((path) => !held.has(path));
      if (missing.length > 0) {
        await add(missing);
        await gitOk(["update-ref", ref, await commit()], worktree);
      }
      return missing;
    };
    return { ref, complete, remove };
  } catch (error) {
    await remove();
    const why = error instanceof Error ? error.message : String(error);
    throw new Error(`WORKTREE_NOT_COPIED: the changed files of ${worktree} cannot be copied, so nothing was thrown away: ${why}`, { cause: error });
  }
}

export interface Discarded {
  readonly paths: readonly string[];
  /** The ref of the copy. */
  readonly kept: string;
}

/**
 * Throws away every uncommitted change of the story worktree, once a copy of its files is on a local ref; undefined when
 * nothing is changed. The five latest copies of a story stay.
 */
export async function keepAndDiscard(context: StoryContext, at: string): Promise<Discarded | undefined> {
  const worktree = context.names.worktree;
  if ((await changedFiles(worktree)).length === 0) return undefined;
  const copy = await copyWorktree(context, at);
  let revealed: string[] = [];
  let changed: string[];
  try {
    changed = await discardChanges(worktree, async () => {
      revealed = await copy.complete();
    });
  } finally {
    await copy.remove();
  }
  // An old copy that git does not delete does no harm: it stays.
  const refs = (await git(["for-each-ref", "--format=%(refname)", keptFolder(context.target)], worktree)).stdout.split("\n");
  for (const old of expiredCopies(refs.filter((ref) => ref !== ""), copy.ref)) await git(["update-ref", "-d", old], worktree);
  return { paths: [...new Set([...changed, ...revealed])].sort(), kept: copy.ref };
}

/** What a person reads about a copy. */
export function keptText({ paths, kept }: Discarded): string {
  return `${String(paths.length)} changed file${paths.length === 1 ? "" : "s"} of the worktree thrown away; see the copy with: git show --stat ${kept}`;
}

/** Throws away what an interrupted run left in the worktree, and logs it as a `discard` record (REQ-004/S-7). */
export async function discardLeftovers(context: StoryContext, clock: Clock): Promise<void> {
  const { names, root, config, target } = context;
  for (const path of [".fx/question.yaml", ".fx/dispute.yaml", ".fx/story.diff", ".fx/proofs"]) await clearHandoff(names.worktree, path);
  const discarded = await keepAndDiscard(context, clock());
  if (discarded === undefined) return;
  await appendStep(root, { at: clock(), level: config.level, target, step: "discard", ...discarded, reason: DISCARD_REASONS.interrupted });
  process.stderr.write(`fx: ${target}: ${keptText(discarded)}\n`);
}

/** Takes the last commit of the story branch back, with a `discard` record of its paths, so no stray commit lands. */
export async function takeBackCommit(context: StoryContext, clock: Clock, paths: readonly string[], reason: string): Promise<void> {
  await gitOk(["reset", "--hard", "--quiet", "HEAD~1"], context.names.worktree);
  await discardChanges(context.names.worktree);
  await appendStep(context.root, { at: clock(), level: context.config.level, target: context.target, step: "discard", paths, reason });
}
