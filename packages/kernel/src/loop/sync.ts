import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { git, gitOk } from "../git/git.ts";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import { isStateFile, planSync, syncDirty } from "../story/sync.ts";
import { changedFiles, filesUnder } from "./worktree.ts";

export type SyncOutcome =
  | { readonly ok: true; readonly head: string; readonly kept: readonly string[] }
  | { readonly ok: false; readonly problems: readonly Problem[] };

function failed(code: string, message: string): SyncOutcome {
  return { ok: false, problems: [problem(code, message, 1)] };
}

async function stateTexts(root: string): Promise<Record<string, string>> {
  const texts: Record<string, string> = {};
  for (const path of (await filesUnder(root, ".factory")).filter(isStateFile)) {
    const text = await readFile(join(root, path), "utf8").catch(() => undefined);
    if (text !== undefined) texts[path] = text;
  }
  return texts;
}

async function blob(root: string, revision: string, path: string): Promise<string | undefined> {
  const result = await git(["show", `${revision}:${path}`], root);
  return result.code === 0 ? result.stdout : undefined;
}

/** Fast-forwards the main checkout to `origin/<main branch>`, keeping the local state files (REQ-006/S-7). */
export async function syncState(root: string, mainBranch: string): Promise<SyncOutcome> {
  const branch = (await git(["symbolic-ref", "--quiet", "--short", "HEAD"], root)).stdout.trim();
  if (branch !== mainBranch) return failed("SYNC_WRONG_BRANCH", `the current branch is \`${branch}\`, not \`${mainBranch}\``);
  const fetched = await git(["fetch", "--quiet", "origin"], root);
  if (fetched.code !== 0) return failed("SYNC_FETCH_FAILED", `git fetch origin failed: ${fetched.stderr.trim()}`);
  const target = `origin/${mainBranch}`;
  if ((await git(["merge-base", "--is-ancestor", "HEAD", target], root)).code !== 0) return failed("SYNC_NOT_FAST_FORWARD", `${target} is not a descendant of HEAD`);
  const changed = await changedFiles(root);
  const dirtyTexts: Record<string, string | undefined> = {};
  const dirtyRemote: Record<string, string | undefined> = {};
  for (const path of changed.filter((item) => !isStateFile(item))) {
    dirtyTexts[path] = await readFile(join(root, path), "utf8").catch(() => undefined);
    dirtyRemote[path] = await blob(root, target, path);
  }
  const dirty = syncDirty({ changed, local: dirtyTexts, remote: dirtyRemote });
  if (dirty.length > 0) return { ok: false, problems: dirty };
  const states = await stateTexts(root);
  const remote: Record<string, string | undefined> = { ...dirtyRemote };
  for (const path of Object.keys(states)) remote[path] = await blob(root, target, path);
  const problems = planSync({ local: states, remote });
  if (problems.length > 0) return { ok: false, problems };
  const local: Record<string, string> = { ...states };
  for (const [path, text] of Object.entries(dirtyTexts)) if (text !== undefined) local[path] = text;
  for (const path of Object.keys(local)) {
    if ((await blob(root, "HEAD", path)) === undefined) await rm(join(root, path), { force: true });
    else await gitOk(["checkout", "HEAD", "--", path], root);
  }
  const merged = await git(["merge", "--ff-only", "--quiet", target], root);
  const restored = Object.entries(local).filter(([path, text]) => {
    const theirs = remote[path];
    return theirs === undefined || !theirs.startsWith(text);
  });
  for (const [path, text] of restored) await writeFile(join(root, path), text);
  if (merged.code !== 0) return failed("SYNC_NOT_FAST_FORWARD", `git merge --ff-only ${target} failed: ${merged.stderr.trim()}`);
  const kept = restored.map(([path]) => path).sort();
  return { ok: true, head: await gitOk(["rev-parse", "HEAD"], root), kept };
}
