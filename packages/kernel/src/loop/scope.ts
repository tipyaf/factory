import { createHash } from "node:crypto";
import { git, gitOk } from "../git/git.ts";
import { appendStep } from "../state/steps.ts";
import { outOfScope } from "../story/scope.ts";
import { inTheWayOf } from "../story/steps.ts";
import { addShownFiles, asBytes, copyWorktree, dropOldCopies, printKept, setAside, withCopy, withUncommitted, type Copy } from "./discard.ts";
import { entriesInside, entryInside, removeInside, restoreInside, type Entry } from "./inside.ts";
import { excludeDependencyFolders, type Clock } from "./start.ts";
import type { StoryContext } from "./story-context.ts";
import { changedFiles } from "./worktree.ts";

/** The exclude file of a repository's shared git folder, as it stood; a link of the user's own is one entry, never followed. */
export interface ExcludeFile {
  readonly gitFolder: string;
  readonly entry: Entry;
}

/** The worktree before a run: what stood at each of its changed paths, its HEAD and the exclude file of the shared git folder. */
export interface Snapshot {
  readonly files: ReadonlyMap<string, Entry>;
  readonly head: string;
  readonly exclude: ExcludeFile;
}

const REASON = "outside writable paths";
const EXCLUDE = "info/exclude";
const ABSENT = "absent";

async function readFiles(worktree: string): Promise<Map<string, Entry>> {
  const paths = await changedFiles(worktree, { renames: false });
  const entries = await entriesInside(worktree, paths);
  return new Map(entries.map((entry, index) => [paths[index] ?? "", entry]));
}

/** The exclude file of the repository `cwd` belongs to. */
export async function readExclude(cwd: string): Promise<ExcludeFile> {
  const gitFolder = await gitOk(["rev-parse", "--path-format=absolute", "--git-common-dir"], cwd);
  return { gitFolder, entry: await entryInside(gitFolder, EXCLUDE) };
}

/** `readExclude` once the file holds the kernel's lines, so that putting it back never takes them from another run. */
export async function readKeptExclude(root: string): Promise<ExcludeFile> {
  await excludeDependencyFolders(root);
  return readExclude(root);
}

/** Puts the exclude file back as it stood, when it changed. */
export async function restoreExclude({ gitFolder, entry }: ExcludeFile): Promise<void> {
  if (printOf(await entryInside(gitFolder, EXCLUDE)) !== printOf(entry)) await restoreInside(gitFolder, EXCLUDE, entry);
}

export async function takeSnapshot(worktree: string): Promise<Snapshot> {
  return { files: await readFiles(worktree), head: await gitOk(["rev-parse", "HEAD"], worktree), exclude: await readExclude(worktree) };
}

/** A text that differs when git would see a difference: the kind, the bytes, the right to execute, a link's own text. A folder is no entry of its own for git. */
function printOf(entry: Entry): string {
  if (entry.kind === "absent" || entry.kind === "folder") return ABSENT;
  if (entry.kind === "other") return "other";
  if (entry.kind === "link") return `link:${entry.target}`;
  return `file:${(entry.mode & 0o111) === 0 ? "" : "x"}:${createHash("sha256").update(entry.bytes).digest("hex")}`;
}

function fingerprints(files: ReadonlyMap<string, Entry>): Record<string, string> {
  return Object.fromEntries([...files].map(([path, entry]) => [path, printOf(entry)]));
}

async function restore(worktree: string, path: string, kept: Entry | undefined): Promise<void> {
  if (kept !== undefined) {
    await restoreInside(worktree, path, kept);
    return;
  }
  const inHead = await git(["cat-file", "-t", `HEAD:${path}`], worktree);
  // A link or a file that stands for a folder of `HEAD` goes; the files of that folder are changed paths of their own.
  // Git itself takes away a link that stands for a folder on the way.
  if (inHead.code === 0 && inHead.stdout.trim() !== "tree") await gitOk(["checkout", "HEAD", "--", path], worktree);
  else await removeInside(worktree, path);
}

function isIgnoreFile(path: string): boolean {
  return path === ".gitignore" || path.endsWith("/.gitignore");
}

/** The paths still changed after the restore. A file the run committed stays in the index once removed; a name that is no UTF-8 text cannot be reached at all. */
function leftOver(before: Readonly<Record<string, string>>, after: Readonly<Record<string, string>>, writable: readonly string[]): string[] {
  return outOfScope({ before, after, writable }).filter((path) => before[path] !== undefined || after[path] !== ABSENT || path.includes("\uFFFD"));
}

/**
 * Takes back every change of the run outside `writable` and records a `discard`; returns the paths (REQ-015/S-4). It works
 * inside the worktree alone, whatever links the run left, and throws `WORKTREE_PATH_UNSAFE` when a change stays. Such a
 * change may be a person's, made meanwhile: a copy of the worktree is on a local ref first, which the record names.
 */
export async function restoreOutOfScope(context: StoryContext, clock: Clock, before: Snapshot, writable: readonly string[], agent: string): Promise<string[]> {
  const worktree = context.names.worktree;
  const beforePrints = fingerprints(before.files);
  const scope = async (): Promise<string[]> => outOfScope({ before: beforePrints, after: fingerprints(await readFiles(worktree)), writable });
  let kept: Copy | undefined;
  const look = async (): Promise<string[]> => {
    const found = await scope();
    if (found.length > 0) kept = await copyWorktree(context, clock(), "step", found);
    return found;
  };
  // A commit of the run is undone first, so that its changes show in the status.
  const seen = (await gitOk(["rev-parse", "HEAD"], worktree)) === before.head ? await look() : await withUncommitted(worktree, before.head, look);
  // A file git cannot copy is moved away only from a path that is put back: the others are the work of the agent, and stay.
  const makeWay = async (copy: Copy | undefined, back: readonly string[]): Promise<void> => {
    if (copy !== undefined) await setAside(context, copy, inTheWayOf(back.map(asBytes)));
  };
  const paths = await withCopy(() => kept?.ref, async () => {
    // Ignore rules changed by the run must not hide its files: take them back before the final listing.
    const restored = seen.filter(isIgnoreFile);
    await makeWay(kept, restored);
    for (const path of restored) await restore(worktree, path, before.files.get(path));
    await restoreExclude(before.exclude);
    const rest = await scope();
    if (kept === undefined && rest.length > 0) kept = await copyWorktree(context, clock(), "step", rest);
    else if (kept !== undefined && rest.length > 0) kept = { ref: kept.ref, untaken: [...kept.untaken, ...(await addShownFiles(context, kept, rest)).untaken] };
    await makeWay(kept, rest);
    for (const path of rest) await restore(worktree, path, before.files.get(path));
    const left = leftOver(beforePrints, fingerprints(await readFiles(worktree)), writable);
    if (left.length > 0) throw new Error(`WORKTREE_PATH_UNSAFE: changes of the run outside its writable paths could not be taken back in ${worktree}: ${left.join(", ")}`);
    return [...new Set([...restored, ...rest])].sort();
  });
  if (kept === undefined || paths.length === 0) return paths;
  const { ref } = kept;
  printKept(context, { paths, kept: ref });
  await dropOldCopies(context, ref, "step");
  await appendStep(context.root, { at: clock(), level: context.config.level, target: context.target, step: "discard", paths, kept: ref, agent, reason: REASON });
  return paths;
}
