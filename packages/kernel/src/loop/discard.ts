import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { git, gitFailure, gitOk } from "../git/git.ts";
import { appendStep } from "../state/steps.ts";
import { DISCARD_REASONS, expiredCopies, keptFolder, keptRef } from "../story/steps.ts";
import { clearHandoff } from "./inside.ts";
import type { Clock } from "./start.ts";
import type { StoryContext } from "./story-context.ts";
import { changedFiles, discardChanges, listed } from "./worktree.ts";

/** The command that shows a copy. */
function showCopy(ref: string): string {
  return `git show --stat ${ref}`;
}

/** The ignore files the worktree changed that the reset puts back: until then they hide files that the clean deletes after it. */
async function changedIgnoreFiles(worktree: string): Promise<string[]> {
  const known = new Set([...(await listed(["ls-files", "--cached", "-z"], worktree)), ...(await listed(["ls-tree", "-r", "--name-only", "-z", "HEAD"], worktree))]);
  return (await changedFiles(worktree, { renames: false })).filter((path) => basename(path).toLowerCase() === ".gitignore" && known.has(path));
}

/**
 * Commits the files of the worktree on a local ref, which no push of branches or tags takes, through an index of its own.
 * The copy is whole before anything is destroyed: git itself fails for a file it cannot take, and the worktree is then as
 * it was. Two kinds of files that the discard deletes are not in `add -A`, and are added by name: one staged against an
 * ignore rule, and one that a changed ignore file hides, which git lists once the ignore files are those of HEAD.
 */
async function copyWorktree(context: StoryContext, at: string): Promise<string> {
  const worktree = context.names.worktree;
  const scratch = await mkdtemp(join(tmpdir(), "fx-discard-"));
  const env = { GIT_INDEX_FILE: join(scratch, "index") };
  const add = async (paths: readonly string[]): Promise<void> => {
    if (paths.length === 0) return;
    const names = join(scratch, "paths");
    await writeFile(names, paths.join("\0"));
    await gitOk(["--literal-pathspecs", "add", "-f", `--pathspec-from-file=${names}`, "--pathspec-file-nul"], worktree, env);
  };
  const commit = async (): Promise<string> => {
    const tree = await gitOk(["write-tree"], worktree, env);
    return gitOk(["commit-tree", tree, "-p", "HEAD", "-m", `discarded(${context.target})`], worktree);
  };
  const addHidden = async (ref: string, ignoreFiles: readonly string[]): Promise<void> => {
    try {
      await gitOk(["--literal-pathspecs", "restore", "--source=HEAD", "--worktree", "--", ...ignoreFiles], worktree);
      const held = new Set(await listed(["ls-files", "--cached", "-z"], worktree, env));
      await add((await listed(["ls-files", "--others", "--exclude-standard", "-z"], worktree)).filter((path) => !held.has(path)));
      await gitOk(["update-ref", ref, await commit()], worktree);
    } catch (error) {
      const back = await Promise.all(ignoreFiles.map((file) => git(["--literal-pathspecs", "restore", `--source=${ref}`, "--worktree", "--", file], worktree)));
      const lost = ignoreFiles.filter((_, index) => back[index]?.code !== 0);
      if (lost.length === 0) throw error;
      throw new Error(`${reasonOf(error)}; but ${lost.join(", ")} could not be put back, see the copy with: ${showCopy(ref)}`, { cause: error });
    }
  };
  try {
    await gitOk(["read-tree", "HEAD"], worktree, env);
    await gitOk(["add", "-A"], worktree, env);
    const gone = new Set(await listed(["ls-files", "--deleted", "-z"], worktree));
    await add((await listed(["ls-files", "--cached", "--ignored", "--exclude-standard", "-z"], worktree)).filter((path) => !gone.has(path)));
    const made = await commit();
    const ref = keptRef(context.target, at, made);
    await gitOk(["update-ref", ref, made], worktree);
    const ignoreFiles = await changedIgnoreFiles(worktree);
    if (ignoreFiles.length > 0) await addHidden(ref, ignoreFiles);
    return ref;
  } catch (error) {
    throw new Error(`WORKTREE_NOT_COPIED: the changed files of ${worktree} cannot be copied, so nothing was thrown away: ${reasonOf(error)}`, { cause: error });
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Does `work`, which destroys what the copy `ref` holds; its error names the copy, since no record does yet. */
export async function withCopy<T>(ref: string | undefined, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (ref === undefined) throw error;
    throw new Error(`${reasonOf(error)}; the changed files of the worktree are in a copy, see it with: ${showCopy(ref)}`, { cause: error });
  }
}

export interface Discarded {
  readonly paths: readonly string[];
  /** The ref of the copy. */
  readonly kept: string;
}

/**
 * Throws away every uncommitted change of the story worktree, once a copy of its files is on a local ref; undefined when
 * nothing is changed. The five latest copies of a story then stay.
 */
export async function keepAndDiscard(context: StoryContext, at: string): Promise<Discarded | undefined> {
  const worktree = context.names.worktree;
  // A file marked `assume-unchanged` is not listed, yet the reset overwrites it: this takes the mark off a changed one. 1 means "some files changed".
  const refreshed = await git(["update-index", "-q", "--really-refresh"], worktree);
  if (refreshed.code > 1) throw new Error(`WORKTREE_NOT_COPIED: the changed files of ${worktree} cannot be listed, so nothing was thrown away: ${gitFailure(refreshed)}`);
  const changed = await changedFiles(worktree);
  if (changed.length === 0) {
    // Ends a merge that changed no file.
    await gitOk(["reset", "--hard", "--quiet"], worktree);
    return undefined;
  }
  const kept = await copyWorktree(context, at);
  const thrown = await withCopy(kept, () => discardChanges(worktree));
  // An old copy that git does not delete does no harm: it stays.
  const refs = (await git(["for-each-ref", "--format=%(refname)", keptFolder(context.target)], worktree)).stdout.split("\n");
  for (const old of expiredCopies(refs.filter((ref) => ref !== ""), kept)) await git(["update-ref", "-d", old], worktree);
  return { paths: [...new Set([...changed, ...thrown])].sort(), kept };
}

/** What a person reads about a copy. */
export function keptText({ paths, kept }: Discarded): string {
  return `${String(paths.length)} changed file${paths.length === 1 ? "" : "s"} of the worktree thrown away; see the copy with: ${showCopy(kept)}`;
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
