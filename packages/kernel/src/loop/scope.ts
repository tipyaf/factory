import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fingerprintText } from "../gate/fingerprint.ts";
import { git, gitOk } from "../git/git.ts";
import { appendStep } from "../state/steps.ts";
import { outOfScope } from "../story/scope.ts";
import type { Clock } from "./start.ts";
import type { StoryContext } from "./story-context.ts";
import { changedFiles } from "./worktree.ts";

/** The changed files of a worktree: their text, or null for a file that is deleted. */
export type Snapshot = ReadonlyMap<string, string | null>;

const REASON = "outside writable paths";

export async function takeSnapshot(worktree: string): Promise<Snapshot> {
  const snapshot = new Map<string, string | null>();
  for (const path of await changedFiles(worktree)) {
    snapshot.set(path, await readFile(join(worktree, path), "utf8").catch(() => null));
  }
  return snapshot;
}

function fingerprints(snapshot: Snapshot): Record<string, string> {
  return Object.fromEntries([...snapshot].map(([path, text]) => [path, text === null ? "absent" : fingerprintText(text)]));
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

/** Takes back every change of the run outside `writable` and records a `discard`; returns the paths (REQ-015/S-4). */
export async function restoreOutOfScope(context: StoryContext, clock: Clock, before: Snapshot, writable: readonly string[], agent: string): Promise<string[]> {
  const worktree = context.names.worktree;
  const paths = outOfScope({ before: fingerprints(before), after: fingerprints(await takeSnapshot(worktree)), writable });
  if (paths.length === 0) return paths;
  for (const path of paths) await restore(worktree, path, before.get(path));
  await appendStep(context.root, { at: clock(), level: context.config.level, target: context.target, step: "discard", paths, agent, reason: REASON });
  return paths;
}
