import { createHash } from "node:crypto";
import { git, gitOk } from "../git/git.ts";
import { appendStep } from "../state/steps.ts";
import { outOfScope } from "../story/scope.ts";
import { entryInside, removeInside, restoreInside, type Entry } from "./inside.ts";
import type { Clock } from "./start.ts";
import type { StoryContext } from "./story-context.ts";
import { changedFiles } from "./worktree.ts";

/** The worktree before a run: what stood at each of its changed paths, its HEAD and the exclude file of the shared git folder. */
export interface Snapshot {
  readonly files: ReadonlyMap<string, Entry>;
  readonly head: string;
  readonly gitFolder: string;
  readonly exclude: Entry;
}

const REASON = "outside writable paths";
const EXCLUDE = "info/exclude";
const ABSENT = "absent";

async function readFiles(worktree: string): Promise<Map<string, Entry>> {
  const files = new Map<string, Entry>();
  for (const path of await changedFiles(worktree, { renames: false })) files.set(path, await entryInside(worktree, path));
  return files;
}

export async function takeSnapshot(worktree: string): Promise<Snapshot> {
  const gitFolder = await gitOk(["rev-parse", "--path-format=absolute", "--git-common-dir"], worktree);
  return {
    files: await readFiles(worktree),
    head: await gitOk(["rev-parse", "HEAD"], worktree),
    gitFolder,
    exclude: await entryInside(gitFolder, EXCLUDE),
  };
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
 * inside the worktree alone, whatever links the run left, and throws `WORKTREE_PATH_UNSAFE` when a change stays.
 */
export async function restoreOutOfScope(context: StoryContext, clock: Clock, before: Snapshot, writable: readonly string[], agent: string): Promise<string[]> {
  const worktree = context.names.worktree;
  const beforePrints = fingerprints(before.files);
  const scope = async (): Promise<string[]> => outOfScope({ before: beforePrints, after: fingerprints(await readFiles(worktree)), writable });
  // A commit of the run is undone first, so that its changes show in the status.
  if ((await gitOk(["rev-parse", "HEAD"], worktree)) !== before.head) await gitOk(["reset", "--soft", before.head], worktree);
  // Ignore rules changed by the run must not hide its files: take them back before the final listing.
  const restored = new Set((await scope()).filter(isIgnoreFile));
  for (const path of restored) await restore(worktree, path, before.files.get(path));
  if (printOf(await entryInside(before.gitFolder, EXCLUDE)) !== printOf(before.exclude)) await restoreInside(before.gitFolder, EXCLUDE, before.exclude);
  const rest = await scope();
  for (const path of rest) await restore(worktree, path, before.files.get(path));
  const paths = [...new Set([...restored, ...rest])].sort();
  if (paths.length === 0) return paths;
  const left = leftOver(beforePrints, fingerprints(await readFiles(worktree)), writable);
  if (left.length > 0) throw new Error(`WORKTREE_PATH_UNSAFE: changes of the run outside its writable paths could not be taken back in ${worktree}: ${left.join(", ")}`);
  await appendStep(context.root, { at: clock(), level: context.config.level, target: context.target, step: "discard", paths, agent, reason: REASON });
  return paths;
}
