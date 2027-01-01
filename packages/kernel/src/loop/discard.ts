import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { git, gitFailure, gitOk } from "../git/git.ts";
import { appendStep } from "../state/steps.ts";
import { DISCARD_REASONS, expiredCopies, keptFolder, keptRef, type CopyTime } from "../story/steps.ts";
import { clearHandoff, entriesInside, entryInside, restoreInside, type Entry } from "./inside.ts";
import type { Clock } from "./start.ts";
import type { StoryContext } from "./story-context.ts";
import { changedFiles, discardChanges, listed } from "./worktree.ts";

/** The command that shows a copy. */
function showCopy(ref: string): string {
  return `git show --stat ${ref}`;
}

/** What an error says of the copy `ref`, which no record names yet. */
function inCopy(ref: string): string {
  return `the changed files of the worktree are in a copy, see it with: ${showCopy(ref)}`;
}

/** The ignore files the worktree changed that the reset puts back: until then they hide files that the clean deletes after it. */
async function changedIgnoreFiles(worktree: string): Promise<string[]> {
  const known = new Set([...(await listed(["ls-files", "--cached", "-z"], worktree)), ...(await listed(["ls-tree", "-r", "--name-only", "-z", "HEAD"], worktree))]);
  return (await changedFiles(worktree, { renames: false })).filter((path) => basename(path).toLowerCase() === ".gitignore" && known.has(path));
}

/** A copy being made, through an index of its own: nothing of the worktree changes. */
interface CopyIndex {
  readonly addAll: () => Promise<void>;
  readonly add: (paths: readonly string[]) => Promise<void>;
  /** Adds the untracked files that git lists now and did not when the copy was made. */
  readonly addShown: () => Promise<void>;
  readonly commit: () => Promise<string>;
}

async function withCopyIndex<T>(context: StoryContext, from: string, work: (index: CopyIndex) => Promise<T>): Promise<T> {
  const worktree = context.names.worktree;
  const scratch = await mkdtemp(join(tmpdir(), "fx-discard-"));
  const env = { GIT_INDEX_FILE: join(scratch, "index") };
  const add = async (paths: readonly string[]): Promise<void> => {
    if (paths.length === 0) return;
    const names = join(scratch, "paths");
    await writeFile(names, paths.join("\0"));
    await gitOk(["--literal-pathspecs", "add", "-f", `--pathspec-from-file=${names}`, "--pathspec-file-nul"], worktree, env);
  };
  const addAll = async (): Promise<void> => {
    await gitOk(["add", "-A"], worktree, env);
  };
  const addShown = async (): Promise<void> => {
    const held = new Set(await listed(["ls-files", "--cached", "-z"], worktree, env));
    await add((await listed(["ls-files", "--others", "--exclude-standard", "-z"], worktree)).filter((path) => !held.has(path)));
  };
  const commit = async (): Promise<string> => gitOk(["commit-tree", await gitOk(["write-tree"], worktree, env), "-p", "HEAD", "-m", `discarded(${context.target})`], worktree);
  try {
    await gitOk(["read-tree", from], worktree, env);
    return await work({ addAll, add, addShown, commit });
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

/**
 * Adds to the copy `ref` the files that a changed ignore file hides, which git lists once the ignore files are those of
 * HEAD. They are then put back byte for byte: a copy changes nothing of the worktree, whether it ends well or not. One that
 * cannot be put back does not stop the others, and the error names it.
 */
async function addHidden(worktree: string, ref: string, index: CopyIndex): Promise<void> {
  const changed = await changedIgnoreFiles(worktree);
  const standing = new Map<string, Entry>();
  for (const path of changed) {
    const entry = await entryInside(worktree, path);
    if (entry.kind === "folder") throw new Error(`${path} is a folder in place of an ignore file; move it elsewhere`);
    // One that is gone hides a file too, when it held an exception to another rule. Where its folder is gone or replaced it hides nothing, and the restore would remove what stands there.
    if (entry.kind !== "absent" || dirname(path) === "." || (await entryInside(worktree, dirname(path))).kind === "folder") standing.set(path, entry);
  }
  if (standing.size === 0) return;
  const errors: unknown[] = [];
  const failed = (error: unknown): void => void errors.push(error);
  const add = async (): Promise<void> => {
    await gitOk(["--literal-pathspecs", "restore", "--source=HEAD", "--worktree", "--", ...standing.keys()], worktree);
    await index.addShown();
    await gitOk(["update-ref", ref, await index.commit()], worktree);
  };
  await add().catch(failed);
  const left: string[] = [];
  for (const [path, entry] of standing) {
    await restoreInside(worktree, path, entry).catch((error: unknown) => {
      failed(error);
      left.push(path);
    });
  }
  if (errors.length === 0) return;
  throw new Error([reasonOf(errors[0]), ...(left.length === 0 ? [] : [`could not be put back, look at: ${left.join(", ")}`, inCopy(ref)])].join("; "), { cause: errors[0] });
}

/**
 * Commits the files of the worktree on a local ref, which no push of branches or tags takes. The copy is whole before
 * anything is destroyed: git itself fails for a file it cannot take. The worktree stays as it was. Two kinds of
 * files that the discard deletes are not in `add -A`, and are added by name: one staged against an ignore rule, and one
 * that a changed ignore file hides.
 */
export async function copyWorktree(context: StoryContext, at: string, time: CopyTime): Promise<string> {
  const worktree = context.names.worktree;
  try {
    return await withCopyIndex(context, "HEAD", async (index) => {
      await index.addAll();
      const ignored = await listed(["ls-files", "--cached", "--ignored", "--exclude-standard", "-z"], worktree);
      const entries = await entriesInside(worktree, ignored);
      await index.add(ignored.filter((_, at) => entries[at]?.kind !== "absent"));
      const made = await index.commit();
      const ref = keptRef(context.target, at, made, time);
      await gitOk(["update-ref", ref, made], worktree);
      await addHidden(worktree, ref, index);
      return ref;
    });
  } catch (error) {
    throw new Error(`WORKTREE_NOT_COPIED: the changed files of ${worktree} cannot be copied, so nothing was thrown away: ${reasonOf(error)}`, { cause: error });
  }
}

/** Adds to the copy `ref` the untracked files that git lists now that the ignore rules of a run are taken back. */
export async function addShownFiles(context: StoryContext, ref: string): Promise<void> {
  try {
    await withCopyIndex(context, ref, async (index) => {
      await index.addShown();
      await gitOk(["update-ref", ref, await index.commit()], context.names.worktree);
    });
  } catch (error) {
    throw new Error(`WORKTREE_NOT_COPIED: a file that an ignore rule hid in ${context.names.worktree} cannot be copied, so it stays there: ${reasonOf(error)}`, { cause: error });
  }
}

/** Deletes the oldest copies beside `kept`. One that git does not delete does no harm: it stays. */
export async function dropOldCopies(context: StoryContext, kept: string, time: CopyTime): Promise<void> {
  const worktree = context.names.worktree;
  const refs = (await git(["for-each-ref", "--format=%(refname)", keptFolder(context.target, time)], worktree)).stdout.split("\n");
  for (const old of expiredCopies(refs.filter((ref) => ref !== ""), kept)) await git(["update-ref", "-d", old], worktree);
}

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Does `work`, which destroys what the copy `refOf` gives holds; its error names the copy, since no record does yet. */
export async function withCopy<T>(refOf: () => string | undefined, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    const ref = refOf();
    if (ref === undefined) throw error;
    throw new Error(`${reasonOf(error)}; ${inCopy(ref)}`, { cause: error });
  }
}

export interface Discarded {
  readonly paths: readonly string[];
  /** The ref of the copy. */
  readonly kept: string;
}

/**
 * Throws away every uncommitted change of the story worktree, once a copy of its files is on a local ref; undefined when
 * nothing is changed. The five latest copies of the same `time` then stay.
 */
export async function keepAndDiscard(context: StoryContext, at: string, time: CopyTime): Promise<Discarded | undefined> {
  const worktree = context.names.worktree;
  // A file marked `assume-unchanged` is not listed, yet the reset overwrites it: this takes the mark off a changed one. 1 means "some files changed".
  const refreshed = await git(["update-index", "--really-refresh"], worktree);
  if (refreshed.code > 1) throw new Error(`WORKTREE_NOT_COPIED: the changed files of ${worktree} cannot be listed, so nothing was thrown away: ${gitFailure(refreshed)}`);
  const changed = await changedFiles(worktree);
  if (changed.length === 0) {
    // Ends a merge that changed no file.
    await gitOk(["reset", "--hard", "--quiet"], worktree);
    return undefined;
  }
  const kept = await copyWorktree(context, at, time);
  await withCopy(() => kept, () => discardChanges(worktree));
  await dropOldCopies(context, kept, time);
  // `status` does not list a file that an ignore file hid.
  const added = await listed(["diff-tree", "-r", "--name-only", "--no-renames", "--diff-filter=A", "-z", "HEAD", kept], worktree);
  return { paths: [...new Set([...changed, ...added])].sort(), kept };
}

/** What a person reads about a copy. */
export function keptText({ paths, kept }: Discarded): string {
  return `${String(paths.length)} changed file${paths.length === 1 ? "" : "s"} of the worktree thrown away; see the copy with: ${showCopy(kept)}`;
}

export function printKept(context: StoryContext, discarded: Discarded): void {
  process.stderr.write(`fx: ${context.target}: ${keptText(discarded)}\n`);
}

/** Throws away what a step left while it worked, before it tries again or ends: what a person changed meanwhile is in the copy too. */
export async function discardInStep(context: StoryContext, clock: Clock): Promise<Discarded | undefined> {
  const discarded = await keepAndDiscard(context, clock(), "step");
  if (discarded !== undefined) printKept(context, discarded);
  return discarded;
}

/** Throws away what an interrupted run left in the worktree, and logs it as a `discard` record (REQ-004/S-7). */
export async function discardLeftovers(context: StoryContext, clock: Clock): Promise<void> {
  const { names, root, config, target } = context;
  for (const path of [".fx/question.yaml", ".fx/dispute.yaml", ".fx/story.diff", ".fx/proofs"]) await clearHandoff(names.worktree, path);
  const discarded = await keepAndDiscard(context, clock(), "start");
  if (discarded === undefined) return;
  await appendStep(root, { at: clock(), level: config.level, target, step: "discard", ...discarded, reason: DISCARD_REASONS.interrupted });
  printKept(context, discarded);
}

/** Does `work` with the branch on `commit`, the changes made since then uncommitted; a failure puts the branch back. */
export async function withUncommitted<T>(worktree: string, commit: string, work: () => Promise<T>): Promise<T> {
  const tip = await gitOk(["rev-parse", "HEAD"], worktree);
  await gitOk(["reset", "--soft", commit], worktree);
  try {
    return await work();
  } catch (error) {
    await git(["reset", "--soft", tip], worktree);
    throw error;
  }
}

/** Takes the last commit of the story branch back, with a `discard` record of its paths, so no stray commit lands. Its changes first become uncommitted ones: one copy holds them and what changed since. */
export async function takeBackCommit(context: StoryContext, clock: Clock, paths: readonly string[], reason: string): Promise<void> {
  const discarded = await withUncommitted(context.names.worktree, "HEAD~1", () => discardInStep(context, clock));
  await appendStep(context.root, { at: clock(), level: context.config.level, target: context.target, step: "discard", paths, ...(discarded === undefined ? {} : { kept: discarded.kept }), reason });
}
