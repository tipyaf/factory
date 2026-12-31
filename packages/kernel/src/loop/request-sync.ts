import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { nodeFs } from "../cli/node-fs.ts";
import { git, gitFailure, gitOk } from "../git/git.ts";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import { readLoopConfig } from "../story/config.ts";
import { requestSyncPlan, type BothChanged } from "../story/request-sync.ts";
import { isRecordFile } from "../story/sync.ts";
import { checkedOutAt, writeBlob } from "./state-commit.ts";

export interface RequestSyncOutcome {
  /** The tip of the integration branch after the command. */
  readonly head: string;
  readonly main: string;
  readonly changed: boolean;
  readonly problems: readonly Problem[];
}

async function changedRecords(root: string, base: string, tip: string): Promise<string[]> {
  const listed = await gitOk(["diff-tree", "-r", "--name-only", "--no-renames", "-z", base, tip, "--", ".factory/state"], root);
  return listed.split("\0").filter(isRecordFile);
}

/** The record files both sides changed; one that a side deleted is left to git. */
async function bothChanged(root: string, tip: string, main: string): Promise<BothChanged[]> {
  const base = await gitOk(["merge-base", tip, main], root);
  const ours = new Set(await changedRecords(root, base, tip));
  const records: BothChanged[] = [];
  for (const path of await changedRecords(root, base, main)) {
    if (!ours.has(path)) continue;
    const branch = await git(["show", `${tip}:${path}`], root);
    const theirs = await git(["show", `${main}:${path}`], root);
    if (branch.code === 0 && theirs.code === 0 && branch.stdout !== theirs.stdout) records.push({ path, branch: branch.stdout, main: theirs.stdout });
  }
  return records;
}

async function commitMerge(root: string, tree: string, writes: Readonly<Record<string, string>>, parents: readonly string[], subject: string): Promise<string> {
  const scratch = await mkdtemp(join(tmpdir(), "fx-index-"));
  try {
    const env = { GIT_INDEX_FILE: join(scratch, "index") };
    await gitOk(["read-tree", tree], root, env);
    for (const [path, text] of Object.entries(writes)) {
      const blob = await writeBlob(root, scratch, text);
      await gitOk(["update-index", "--add", "--cacheinfo", `100644,${blob},${path}`], root, env);
    }
    const written = await gitOk(["write-tree"], root, env);
    return await gitOk(["commit-tree", written, ...parents.flatMap((parent) => ["-p", parent]), "-m", subject], root);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

/** Merges the local `main` into the request's integration branch, without a checkout (REQ-074/S-8). */
export async function syncRequest(root: string, request: string): Promise<RequestSyncOutcome> {
  const config = readLoopConfig((await nodeFs.readText(join(root, ".factory", "project.yaml"))) ?? "");
  const ref = `refs/heads/fx/${request}/integration`;
  const resolve = async (name: string): Promise<string> => (await git(["rev-parse", "--verify", "--quiet", name], root)).stdout.trim();
  const tip = await resolve(ref);
  const main = await resolve(`refs/heads/${config.mainBranch}`);
  const unchanged = (problems: readonly Problem[]): RequestSyncOutcome => ({ head: tip, main, changed: false, problems });
  const refused = (code: string, message: string): RequestSyncOutcome => unchanged([problem(code, message, 1)]);
  if (tip === "" || main === "") return refused("REQUEST_NO_BRANCH", `${tip === "" ? ref : config.mainBranch} does not exist`);
  if ((await git(["merge-base", "--is-ancestor", main, tip], root)).code === 0) return unchanged([]);
  const where = await checkedOutAt(root, ref);
  if (where !== undefined) return refused("REQUEST_BRANCH_CHECKED_OUT", `fx/${request}/integration is checked out in ${where}; merge ${config.mainBranch} there`);
  const merged = await git(["merge-tree", "--write-tree", "--name-only", "--no-messages", "-z", tip, main], root);
  if (merged.code !== 0 && merged.code !== 1) return refused("REQUEST_SYNC_FAILED", `git could not merge ${config.mainBranch}: ${gitFailure(merged)}`);
  const [tree = "", ...conflicts] = merged.stdout.split("\0").filter((field) => field !== "");
  const plan = requestSyncPlan(conflicts, await bothChanged(root, tip, main));
  if (plan.problems.length > 0) return unchanged(plan.problems);
  const commit = await commitMerge(root, tree, plan.writes, [tip, main], `sync(${request}): main at ${main.slice(0, 7)}`);
  if ((await git(["update-ref", ref, commit, tip], root)).code !== 0) {
    return refused("REQUEST_BRANCH_MOVED", `fx/${request}/integration moved while ${config.mainBranch} was merged; run the command again`);
  }
  return { head: commit, main, changed: true, problems: [] };
}
