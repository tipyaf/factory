import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { nodeFs } from "../cli/node-fs.ts";
import { git, gitOk } from "../git/git.ts";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import { readLoopConfig } from "../story/config.ts";
import { stateCommitFiles } from "../story/land.ts";
import { stateCommitPlan, stateOnlyCommit, type FileChange, type StateFileTexts } from "../story/state-commit.ts";

export type StateCommitOutcome =
  | { readonly state: "committed"; readonly commit: string }
  | { readonly state: "unchanged" }
  | { readonly state: "no-branch" }
  | { readonly problems: readonly Problem[] };

/** The path of the worktree that has `ref` checked out, when one does. */
async function checkedOutAt(root: string, ref: string): Promise<string | undefined> {
  const listed = await gitOk(["worktree", "list", "--porcelain"], root);
  const entry = listed.split("\n\n").find((item) => item.split("\n").includes(`branch ${ref}`));
  return entry?.split("\n")[0]?.replace(/^worktree /, "");
}

async function stateFiles(root: string, request: string): Promise<string[]> {
  const names = await readdir(join(root, ".factory", "state")).catch(() => []);
  return stateCommitFiles(request, names.filter((name) => name.endsWith(".jsonl")).map((name) => `.factory/state/${name}`));
}

type Attempt = { readonly state: "committed"; readonly commit: string } | { readonly state: "unchanged" } | { readonly state: "moved" } | { readonly problems: readonly Problem[] };

async function attempt(root: string, ref: string, tip: string, paths: readonly string[], subject: string): Promise<Attempt> {
  const files: Record<string, StateFileTexts> = {};
  for (const path of paths) {
    const shown = await git(["show", `${tip}:${path}`], root);
    files[path] = { work: (await nodeFs.readText(join(root, path))) ?? "", tip: shown.code === 0 ? shown.stdout : undefined };
  }
  const plan = stateCommitPlan(files);
  if (plan.problems.length > 0) return { problems: plan.problems };
  const written = Object.entries(plan.writes);
  if (written.length === 0) return { state: "unchanged" };
  const scratch = await mkdtemp(join(tmpdir(), "fx-index-"));
  try {
    const env = { GIT_INDEX_FILE: join(scratch, "index") };
    await gitOk(["read-tree", tip], root, env);
    for (const [path, text] of written) {
      const file = join(scratch, "blob");
      await writeFile(file, text);
      const blob = await gitOk(["hash-object", "-w", "--no-filters", "--", file], root);
      await gitOk(["update-index", "--add", "--cacheinfo", `100644,${blob},${path}`], root, env);
    }
    const tree = await gitOk(["write-tree"], root, env);
    const commit = await gitOk(["commit-tree", tree, "-p", tip, "-m", subject], root);
    const moved = await git(["update-ref", ref, commit, tip], root);
    return moved.code === 0 ? { state: "committed", commit } : { state: "moved" };
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

export async function changesOf(root: string, commit: string): Promise<FileChange[]> {
  const raw = await git(["diff-tree", "-r", "--raw", "--no-renames", "--no-commit-id", "-z", commit], root);
  const fields = raw.stdout.split("\0");
  const changes: FileChange[] = [];
  for (let at = 0; at + 1 < fields.length; at += 2) {
    const [, , mode = "", , , status = ""] = /^:(\d+) (\d+) ([0-9a-f]+) ([0-9a-f]+) (\w)/.exec(fields[at] ?? "") ?? [];
    const path = fields[at + 1] ?? "";
    const before = status === "A" ? undefined : await git(["show", `${commit}~1:${path}`], root);
    const after = status === "D" ? undefined : await git(["show", `${commit}:${path}`], root);
    changes.push({ path, status, mode, before: before?.stdout, after: after?.stdout });
  }
  return changes;
}

/** The commits whose content is the tested one: the tip, each state-only commit below it and the first commit that is not. */
export async function sameHeads(root: string, head: string): Promise<Set<string>> {
  const heads = new Set([head]);
  let commit = head;
  for (;;) {
    const parents = (await git(["rev-list", "--parents", "-n", "1", commit], root)).stdout.trim().split(" ").slice(1);
    const [parent] = parents;
    if (parents.length !== 1 || parent === undefined || !stateOnlyCommit(await changesOf(root, commit))) return heads;
    heads.add(parent);
    commit = parent;
  }
}

/** Commits the main checkout's new state records on `fx/<request>/integration` through a temporary index, leaving its `HEAD`, index and files alone (REQ-034/S-1). */
export async function commitStateRecords(root: string, request: string, subject: string): Promise<StateCommitOutcome> {
  const ref = `refs/heads/fx/${request}/integration`;
  const mainBranch = readLoopConfig((await nodeFs.readText(join(root, ".factory", "project.yaml"))) ?? "").mainBranch;
  const exists = await git(["rev-parse", "--verify", "--quiet", ref], root);
  if (exists.code !== 0 || (await git(["merge-base", "--is-ancestor", ref, mainBranch], root)).code === 0) return { state: "no-branch" };
  const where = await checkedOutAt(root, ref);
  if (where !== undefined) {
    return { problems: [problem("STATE_COMMIT_CHECKED_OUT", `fx/${request}/integration is checked out in ${where}; commit the records there`, 1)] };
  }
  const paths = await stateFiles(root, request);
  let result = await attempt(root, ref, exists.stdout.trim(), paths, subject);
  if ("state" in result && result.state === "moved") {
    result = await attempt(root, ref, await gitOk(["rev-parse", ref], root), paths, subject);
  }
  if ("state" in result && result.state === "moved") {
    return { problems: [problem("STATE_COMMIT_MOVED", `fx/${request}/integration moved while the records were committed; run the command again`, 1)] };
  }
  return result;
}
