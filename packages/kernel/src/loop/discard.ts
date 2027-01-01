import { copyFile, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { git, gitFailure, gitOk, type GitResult } from "../git/git.ts";
import { appendStep } from "../state/steps.ts";
import { asideFolder, COPY_EMAIL, DISCARD_REASONS, expiredCopies, foldedName, foldersOf, inTheWayOf, keptFolder, keptRef, type CopyTime } from "../story/steps.ts";
import { clearHandoff, moveInside, removeInside } from "./inside.ts";
import type { Clock } from "./start.ts";
import type { StoryContext } from "./story-context.ts";
import { absentFrom, changedFiles, listed, trackedOtherwise, trackedPaths } from "./worktree.ts";

/** The command that shows a copy. */
function showCopy(ref: string): string {
  return `git show --stat ${ref}`;
}

/** What an error says of the copy `ref`, which no record names yet. */
function inCopy(ref: string): string {
  return `the changed files of the worktree are in a copy, see it with: ${showCopy(ref)}`;
}

/** The identity of the commit of a copy: no person has it, so a copy is told from their work, and a machine with no git identity makes copies too. */
const COPY_AUTHOR = Object.fromEntries(["AUTHOR", "COMMITTER"].flatMap((who) => [[`GIT_${who}_NAME`, "fx"], [`GIT_${who}_EMAIL`, COPY_EMAIL]]));

const asText = (path: string): string => Buffer.from(path, "latin1").toString("utf8");
/** A path as `listedBytes` gives it. */
export const asBytes = (path: string): string => Buffer.from(path, "utf8").toString("latin1");

/** The paths git lists, one character for each byte of a name: a name need not be UTF-8 text. */
const listedBytes = (args: readonly string[], worktree: string, env?: Readonly<Record<string, string>>): Promise<string[]> => listed(args, worktree, env, "latin1");

const folded = (path: string): string => foldedName(asText(path));

/** Those of `paths` that are no file of `tracked` under another spelling; as `listedBytes` gives them. */
async function newIn(worktree: string, paths: readonly string[], tracked: readonly string[]): Promise<string[]> {
  const same = await trackedOtherwise(worktree, paths.map(asText), tracked);
  return paths.filter((path) => !same.has(asText(path)));
}

/** A copy of changed files on a local ref. */
export interface Copy {
  readonly ref: string;
  /** The files git cannot take, as `listedBytes` names them: one it cannot read, or whose text does not fit its encoding. They are not in the copy. */
  readonly untaken: readonly string[];
}

/** An index beside that of the worktree, in a folder of its own. */
interface OwnIndex {
  readonly scratch: string;
  readonly file: string;
  readonly env: Readonly<Record<string, string>>;
  /** Runs git on this index, for the paths alone: in a file, since a command line has no room for many names. */
  readonly onPaths: (args: readonly string[], paths: readonly string[]) => Promise<GitResult>;
}

async function withOwnIndex<T>(worktree: string, work: (index: OwnIndex) => Promise<T>): Promise<T> {
  const scratch = await mkdtemp(join(tmpdir(), "fx-discard-"));
  const file = join(scratch, "index");
  const env = { GIT_INDEX_FILE: file };
  const onPaths = async (args: readonly string[], paths: readonly string[]): Promise<GitResult> => {
    const names = join(scratch, "paths");
    await writeFile(names, paths.join("\0"), "latin1");
    return git(["--literal-pathspecs", ...args, `--pathspec-from-file=${names}`, "--pathspec-file-nul"], worktree, env);
  };
  try {
    return await work({ scratch, file, env, onPaths });
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

/** A copy being made, through an index of its own: nothing of the worktree changes. */
interface CopyIndex {
  readonly env: Readonly<Record<string, string>>;
  readonly remove: (paths: readonly string[]) => Promise<void>;
  /** Adds the files, ignored ones too; gives those git cannot take. */
  readonly add: (paths: readonly string[]) => Promise<string[]>;
  readonly commit: (untaken: readonly string[]) => Promise<string>;
}

const withCopyIndex = <T>(context: StoryContext, from: string, work: (index: CopyIndex) => Promise<T>): Promise<T> => withOwnIndex(context.names.worktree, async ({ scratch, env, onPaths }) => {
  const worktree = context.names.worktree;
  const remove = async (paths: readonly string[]): Promise<void> => {
    if (paths.length === 0) return;
    const removed = await onPaths(["rm", "--cached", "--force", "--quiet", "--sparse"], paths);
    if (removed.code !== 0) throw new Error(gitFailure(removed));
  };
  const add = async (paths: readonly string[]): Promise<string[]> => {
    if (paths.length === 0 || (await onPaths(["add", "--force", "--sparse"], paths)).code === 0) return [];
    if (paths.length === 1) return [...paths];
    // One file that git cannot take stops them all: halves find it.
    const half = Math.ceil(paths.length / 2);
    return [...(await add(paths.slice(0, half))), ...(await add(paths.slice(half)))];
  };
  const commit = async (untaken: readonly string[]): Promise<string> => {
    // In a file: a command line has no room for many names.
    const message = join(scratch, "message");
    const missing = untaken.length === 0 ? "" : `\nNot in this copy, since git cannot take them:\n${untaken.map(asText).join("\n")}\n`;
    await writeFile(message, `discarded(${context.target})\n${missing}`);
    return gitOk(["commit-tree", await gitOk(["write-tree"], worktree, env), "-p", "HEAD", "-F", message], worktree, COPY_AUTHOR);
  };
  await gitOk(["read-tree", from], worktree, env);
  return work({ env, remove, add, commit });
});

/**
 * Commits the files of the worktree on a local ref, which no push of branches or tags takes; the worktree stays as it was.
 * The files come from the disk, compared with `HEAD`, never from what one command of git happens to see. Beside the
 * tracked files, those that a reset or a restore can remove are: each one git shows, each staged one, and each one, ignored
 * or not, that stands below or in place of a path which is gone, or of one of `restored`.
 */
export async function copyWorktree(context: StoryContext, at: string, time: CopyTime, restored: readonly string[] = []): Promise<Copy> {
  const worktree = context.names.worktree;
  try {
    return await withCopyIndex(context, "HEAD", async (index) => {
      const tracked = await listedBytes(["status", "--porcelain=v1", "-uno", "--no-renames", "-z"], worktree, index.env);
      const gone = tracked.filter((entry) => entry[1] === "D").map((entry) => entry.slice(3));
      // Folded: git can show a staged file under another spelling.
      const known = new Set([...(await listedBytes(["ls-files", "--others", "--exclude-standard", "-z"], worktree, index.env)), ...(await listedBytes(["ls-files", "--cached", "-z"], worktree))].map(folded));
      const replaced = inTheWayOf([...gone, ...restored.map(asBytes)]);
      const others = (await listedBytes(["ls-files", "--others", "-z"], worktree, index.env)).filter((path) => known.has(folded(path)) || replaced(path));
      // A sparse worktree leaves files out: they are not on the disk, yet nobody deleted them.
      const leftOut = new Set((await listedBytes(["ls-files", "-t", "--cached", "-z"], worktree)).filter((entry) => entry.startsWith("S ")).map((entry) => entry.slice(2)));
      await index.remove(gone.filter((path) => !leftOut.has(path)));
      const untaken = await index.add([...tracked.filter((entry) => entry[1] !== "D").map((entry) => entry.slice(3)), ...(await newIn(worktree, others, await trackedPaths(worktree, index.env)))]);
      const made = await index.commit(untaken);
      const ref = keptRef(context.target, at, made, time);
      await gitOk(["update-ref", ref, made], worktree);
      return { ref, untaken };
    });
  } catch (error) {
    throw new Error(`WORKTREE_NOT_COPIED: the changed files of ${worktree} cannot be copied, so nothing was thrown away: ${reasonOf(error)}`, { cause: error });
  }
}

/**
 * Adds to the copy the untracked files that git shows now that changed ignore rules are taken back, and those that the
 * restore of `restored` removes. Gives the files that git cannot take among these. What the copy holds stays as it is: a
 * path that it has, or that has one of its files above or below, was written by the kernel since (an ignore file put back).
 */
export async function addShownFiles(context: StoryContext, { ref, untaken: before }: Copy, restored: readonly string[] = []): Promise<Copy> {
  const worktree = context.names.worktree;
  try {
    return await withCopyIndex(context, ref, async (index) => {
      const shown = new Set(await listedBytes(["ls-files", "--others", "--exclude-standard", "-z"], worktree));
      const replaced = inTheWayOf(restored.map(asBytes));
      const found = restored.length === 0 ? [...shown] : (await listedBytes(["ls-files", "--others", "-z"], worktree)).filter((path) => shown.has(path) || replaced(path));
      const held = new Set(await listedBytes(["ls-files", "--cached", "-z"], worktree, index.env));
      const above = new Set([...held].flatMap(foldersOf));
      const unheld = found.filter((path) => !held.has(path) && !above.has(path) && !foldersOf(path).some((folder) => held.has(folder)));
      // The index of the worktree too: after a reset it has the files that the copy shows as removed.
      const files = await newIn(worktree, unheld, [...(await trackedPaths(worktree, index.env)), ...(await trackedPaths(worktree))]);
      if (files.length === 0) return { ref, untaken: [] };
      const untaken = await index.add(files);
      await gitOk(["update-ref", ref, await index.commit([...new Set([...before, ...untaken])])], worktree);
      return { ref, untaken };
    });
  } catch (error) {
    throw new Error(`WORKTREE_NOT_COPIED: a file that an ignore rule hid in ${worktree} cannot be copied, so it stays there: ${reasonOf(error)}`, { cause: error });
  }
}

/** Moves the files that are not in the copy, and that `removed` names, out of the worktree before they are removed: a file git cannot take is not lost, and stops no step. */
export async function setAside(context: StoryContext, { ref, untaken }: Copy, removed: (path: string) => boolean = () => true): Promise<void> {
  const moved: string[] = [];
  try {
    for (const path of untaken.filter(removed)) {
      const name = asText(path);
      try {
        if (asBytes(name) !== path) throw new Error("its name is no UTF-8 text");
        if (await moveInside(context.names.worktree, name, context.root, `${asideFolder(ref)}/${name}`)) moved.push(name);
      } catch (error) {
        throw new Error(`WORKTREE_NOT_COPIED: ${name} of ${context.names.worktree} can neither be copied nor moved, so it stays there: ${reasonOf(error)}`, { cause: error });
      }
    }
  } finally {
    // Also when a later file stops the step: the next run does not see those that are gone.
    if (moved.length > 0) process.stderr.write(`fx: ${context.target}: git cannot copy ${moved.join(", ")}; moved to ${join(context.root, asideFolder(ref))}\n`);
  }
}

/** Deletes the oldest copies beside `kept`, each with the files moved for it. One that git does not delete does no harm: it stays. */
export async function dropOldCopies(context: StoryContext, kept: string, time: CopyTime): Promise<void> {
  const worktree = context.names.worktree;
  const refs = (await git(["for-each-ref", "--format=%(refname)", keptFolder(context.target, time)], worktree)).stdout.split("\n");
  for (const old of expiredCopies(refs.filter((ref) => ref !== ""), kept)) {
    if ((await git(["update-ref", "-d", old], worktree)).code === 0) await removeInside(context.root, asideFolder(old)).catch(() => undefined);
  }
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

/** How many paths one command line takes: the longest names fit too. */
const NAMED_AT_ONCE = 200;

/** How many times in a row git may stop with nothing written in between: one cause often stops it at each file, and each stop takes a run of git. */
const STOPS = 10;

/** How many names, and how many lines of git, an error shows. */
const SHOWN = 10;

/** The tracked files that are missing and that git did not write. */
interface Unwritten {
  readonly paths: readonly string[];
  /** What git said, each line once. */
  readonly reasons: readonly string[];
  /** How many of `paths`, the last ones, git was not asked to write, since it had stopped too many times in a row. */
  readonly untried: number;
}

/**
 * Writes the tracked files that are missing, and the empty folders of submodules. The reset and the clean can delete a
 * tracked file that nobody changed: one that the index names twice, or one seen through a link whose target is then removed.
 * Each run of git gets only names looked at just before, and none a second time once its file stands: what a person writes in
 * one that git has put back stays. Git also replaces a link or a file that stands in place of one of their folders: the copy
 * has it. A name that is no UTF-8 text cannot be given here, so it counts as not written.
 */
async function writeMissing(worktree: string): Promise<Unwritten> {
  const queue = await listed(["ls-files", "--deleted", "-z"], worktree);
  const paths: string[] = [];
  const reasons = new Set<string>();
  let stops = 0;
  while (queue.length > 0 && stops < STOPS) {
    const given = await absentFrom(worktree, queue.splice(0, NAMED_AT_ONCE));
    if (given.length === 0) continue;
    // On macOS git composes the letters of the names of a command line too.
    // With more than one worker, git writes the plain files last: a stop would leave those before it unwritten too.
    const written = await git(["-c", "core.precomposeunicode=false", "-c", "checkout.workers=1", "checkout-index", "--quiet", "--index", "--force", "--", ...given], worktree);
    const left = written.code === 0 ? [] : await absentFrom(worktree, given);
    if (left.length < given.length) stops = 0;
    if (written.code === 0) continue;
    for (const line of gitFailure(written).split("\n")) reasons.add(line);
    if (left.length === 0 || written.code === 1) {
      // 1: git went on to the last name, or it was killed or never started: then those that it did not try are in `left` too.
      // When each file stands, git may have written one in part: none of them counts as written.
      paths.push(...(left.length === 0 ? given : left));
    } else {
      // Git stopped at one file, before those that follow it: they are given again without it.
      stops += 1;
      paths.push(...left.slice(0, 1));
      queue.unshift(...left.slice(1));
    }
  }
  return { paths: [...paths, ...queue], reasons: [...reasons], untried: queue.length };
}

/** The first of `entries`, and how many more there are. */
function firstOf(entries: readonly string[], between: string): string {
  const more = entries.length - SHOWN;
  return `${entries.slice(0, SHOWN).join(between)}${more > 0 ? `${between}and ${String(more)} more` : ""}`;
}

/** The refusal of a discard that leaves `paths`. */
function notClean(worktree: string, paths: readonly string[], { reasons, untried }: Unwritten): string {
  const said = reasons.length === 0 ? "" : `; git says: ${firstOf(reasons, "\n")}`;
  const notTried = untried === 0 ? "" : `; git failed ${String(STOPS)} times in a row with nothing written in between, so ${String(untried)} more were not tried: the next run writes them once git can write the first ones`;
  return `WORKTREE_NOT_CLEAN: git leaves these changes in ${worktree}, move away what stands at each path, its folder too, then run the command again: ${firstOf(paths, ", ")}${notTried}${said}`;
}

/**
 * Holds the rule of a discard: at its end no tracked file is missing, whatever its name and whoever removed it, and nothing
 * of `paths` is left. Git puts no file back that a sparse worktree or a mark leaves out, nor removes what stands in its
 * place. A file that shows as modified does not count: a rule for line ends can show it so in a clean worktree.
 */
async function refuseLeftovers(worktree: string, paths: readonly string[], unwritten: Unwritten): Promise<void> {
  const thrownAway = new Set(paths);
  const entries = await listed(["status", "--porcelain=v1", "-uall", "--no-renames", "-z"], worktree);
  const shown = entries.filter((entry) => entry[1] === "D" || (entry[1] !== "M" && thrownAway.has(entry.slice(3)))).map((entry) => entry.slice(3));
  const spelled = await trackedOtherwise(worktree, shown, await trackedPaths(worktree));
  // Those git cannot write too: a mark can hide from the status that they are missing.
  const left = [...new Set([...shown.filter((path) => !spelled.has(path)), ...unwritten.paths])];
  if (left.length > 0) throw new Error(notClean(worktree, left, unwritten));
}

/**
 * Deletes the new files of the worktree. To git, a tracked file that the disk spells in another way (`trackedOtherwise`) is a
 * new one: the clean reads an index that has this spelling too, so that what a person writes in such a file meanwhile stays.
 * It starts as a copy of the index of the worktree, whose marks say which ignore files count although a sparse worktree leaves
 * them out. `writeMissing` then makes the empty folders of submodules again.
 */
async function cleanNew(worktree: string): Promise<void> {
  const clean = ["clean", "-fd", "--quiet"];
  const shown = await listedBytes(["ls-files", "--others", "--exclude-standard", "-z"], worktree);
  const spelled = await trackedOtherwise(worktree, shown.map(asText), await trackedPaths(worktree));
  if (spelled.size === 0) {
    await gitOk(clean, worktree);
    return;
  }
  await withOwnIndex(worktree, async ({ file, env, onPaths }) => {
    await copyFile(await gitOk(["rev-parse", "--path-format=absolute", "--git-path", "index"], worktree), file);
    const named = await onPaths(["add", "--intent-to-add", "--force", "--sparse"], [...spelled].map(asBytes));
    if (named.code !== 0) throw new Error(gitFailure(named));
    await gitOk(clean, worktree, env);
  });
}

/**
 * Throws away every uncommitted change of the story worktree, once a copy of its files is on a local ref; undefined when
 * nothing is changed. The five latest copies of the same `time` then stay. What git leaves there stops it, but not before
 * the removal of the whole worktree (`removed`).
 */
export async function keepAndDiscard(context: StoryContext, at: string, time: CopyTime, { removed = false }: { readonly removed?: boolean } = {}): Promise<Discarded | undefined> {
  const worktree = context.names.worktree;
  // A file marked `assume-unchanged` is not listed, yet the reset overwrites it: this takes the mark off a changed one. 1 means "some files changed".
  const refreshed = await git(["update-index", "--really-refresh"], worktree);
  if (refreshed.code > 1) throw new Error(`WORKTREE_NOT_COPIED: the changed files of ${worktree} cannot be listed, so nothing was thrown away: ${gitFailure(refreshed)}`);
  const shown = await changedFiles(worktree);
  // `HEAD` too: a file whose removal is staged is listed once, as removed.
  const spelled = await trackedOtherwise(worktree, shown, [...(await trackedPaths(worktree)), ...(await listed(["ls-tree", "-r", "--name-only", "-z", "HEAD"], worktree))]);
  const changed = shown.filter((path) => !spelled.has(path));
  if (changed.length === 0) {
    // Ends a merge that changed no file.
    await gitOk(["reset", "--hard", "--quiet"], worktree);
    return undefined;
  }
  const copy = await copyWorktree(context, at, time);
  const kept = copy.ref;
  return withCopy(() => kept, async () => {
    await setAside(context, copy);
    await gitOk(["reset", "--hard", "--quiet"], worktree);
    let late: Copy;
    try {
      // The ignore files are those of `HEAD` again: what a changed one hid is copied before the clean deletes it.
      late = await addShownFiles(context, copy);
      await setAside(context, late);
      await cleanNew(worktree);
    } catch (error) {
      // Here too: the next commit would take a missing file for a removed one.
      const unwritten = await writeMissing(worktree);
      if (unwritten.paths.length === 0) throw error;
      throw new Error(`${reasonOf(error)}; ${notClean(worktree, unwritten.paths, unwritten)}`, { cause: error });
    }
    const unwritten = await writeMissing(worktree);
    const added = await listed(["diff-tree", "-r", "--name-only", "--no-renames", "--diff-filter=A", "-z", "HEAD", kept], worktree);
    const paths = [...new Set([...changed, ...added, ...[...copy.untaken, ...late.untaken].map(asText)])].sort();
    if (!removed) await refuseLeftovers(worktree, paths, unwritten);
    await dropOldCopies(context, kept, time);
    return { paths, kept };
  });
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
  // Said first: the files are gone, also when the record cannot be written.
  printKept(context, discarded);
  await appendStep(root, { at: clock(), level: config.level, target, step: "discard", ...discarded, reason: DISCARD_REASONS.interrupted });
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
