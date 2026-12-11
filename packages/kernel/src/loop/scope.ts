import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fingerprintText } from "../gate/fingerprint.ts";
import { git, gitOk } from "../git/git.ts";
import { appendStep } from "../state/steps.ts";
import { outOfScope } from "../story/scope.ts";
import type { Clock } from "./start.ts";
import type { StoryContext } from "./story-context.ts";
import { changedFiles } from "./worktree.ts";

/** The worktree before a run: the text of its changed files (null when deleted), its HEAD and the shared exclude file. */
export interface Snapshot {
  readonly files: ReadonlyMap<string, string | null>;
  readonly head: string;
  readonly excludeFile: string;
  readonly exclude: string | null;
}

const REASON = "outside writable paths";

async function readFiles(worktree: string): Promise<Map<string, string | null>> {
  const files = new Map<string, string | null>();
  for (const path of await changedFiles(worktree, { renames: false })) {
    files.set(path, await readFile(join(worktree, path), "utf8").catch(() => null));
  }
  return files;
}

export async function takeSnapshot(worktree: string): Promise<Snapshot> {
  const excludeFile = join(await gitOk(["rev-parse", "--path-format=absolute", "--git-common-dir"], worktree), "info", "exclude");
  return {
    files: await readFiles(worktree),
    head: await gitOk(["rev-parse", "HEAD"], worktree),
    excludeFile,
    exclude: await readFile(excludeFile, "utf8").catch(() => null),
  };
}

function fingerprints(files: ReadonlyMap<string, string | null>): Record<string, string> {
  return Object.fromEntries([...files].map(([path, text]) => [path, text === null ? "absent" : fingerprintText(text)]));
}

async function restore(worktree: string, path: string, kept: string | null | undefined): Promise<void> {
  const file = join(worktree, path);
  if (kept === undefined) {
    const inHead = (await git(["cat-file", "-e", `HEAD:${path}`], worktree)).code === 0;
    if (inHead) await gitOk(["checkout", "HEAD", "--", path], worktree);
    else await rm(file, { force: true });
  } else if (kept === null) {
    await rm(file, { force: true });
  } else {
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, kept);
  }
}

function isIgnoreFile(path: string): boolean {
  return path === ".gitignore" || path.endsWith("/.gitignore");
}

/** Takes back every change of the run outside `writable` and records a `discard`; returns the paths (REQ-015/S-4). */
export async function restoreOutOfScope(context: StoryContext, clock: Clock, before: Snapshot, writable: readonly string[], agent: string): Promise<string[]> {
  const worktree = context.names.worktree;
  const beforePrints = fingerprints(before.files);
  const scope = async (): Promise<string[]> => outOfScope({ before: beforePrints, after: fingerprints(await readFiles(worktree)), writable });
  // A commit of the run is undone first, so that its changes show in the status.
  if ((await gitOk(["rev-parse", "HEAD"], worktree)) !== before.head) await gitOk(["reset", "--soft", before.head], worktree);
  // Ignore rules changed by the run must not hide its files: take them back before the final listing.
  const restored = new Set((await scope()).filter(isIgnoreFile));
  for (const path of restored) await restore(worktree, path, before.files.get(path));
  const exclude = await readFile(before.excludeFile, "utf8").catch(() => null);
  if (exclude !== before.exclude) {
    if (before.exclude === null) await rm(before.excludeFile, { force: true });
    else await writeFile(before.excludeFile, before.exclude);
  }
  const rest = await scope();
  for (const path of rest) await restore(worktree, path, before.files.get(path));
  const paths = [...new Set([...restored, ...rest])].sort();
  if (paths.length === 0) return paths;
  await appendStep(context.root, { at: clock(), level: context.config.level, target: context.target, step: "discard", paths, agent, reason: REASON });
  return paths;
}
