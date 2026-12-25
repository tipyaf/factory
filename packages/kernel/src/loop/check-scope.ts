import { treeEntries } from "../check/box-kernel.ts";
import { decideScope, parseRawDiff, SCOPE_TABLE_PATH, type Scope } from "../check/check-scope.ts";
import { git, type GitResult } from "../git/git.ts";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import { readTree } from "./box-kernel.ts";

const TREE_TIMEOUT_MS = 60_000;

/** A replaced object or a local graft would change what the commits hold. */
export const objects = (args: readonly string[], root: string, encoding?: BufferEncoding): Promise<GitResult> =>
  git(["--no-replace-objects", ...args], root, { GIT_GRAFT_FILE: "/dev/null" }, undefined, encoding);

/** The full ids of the two commits, when `base` is an ancestor of `head`. */
export async function scopeCommits(root: string, base: string, head: string): Promise<{ base: string; head: string } | { problems: Problem[] }> {
  const refused = (message: string): { problems: Problem[] } => ({ problems: [problem("SCOPE_COMMIT", message, 1)] });
  const commit = async (revision: string): Promise<string | undefined> => {
    const found = await objects(["rev-parse", "--verify", "--quiet", "--end-of-options", `${revision}^{commit}`], root);
    return found.code === 0 ? found.stdout.trim() : undefined;
  };
  const [from, to] = [await commit(base), await commit(head)];
  if (from === undefined || to === undefined) return refused(`${from === undefined ? base : head} is not a commit of the repository`);
  if ((await objects(["merge-base", "--is-ancestor", from, to], root)).code !== 0) return refused(`${base} is not an ancestor of ${head}`);
  return { base: from, head: to };
}

/** The table of `commit`; `undefined` when it has none, it is not a plain file or it cannot be read. */
async function tableOf(commit: string, root: string): Promise<string | undefined> {
  const listed = await objects(["ls-tree", "-z", "--full-tree", commit, "--", SCOPE_TABLE_PATH], root);
  const [entry] = (listed.code === 0 ? treeEntries(listed.stdout) : undefined) ?? [];
  if (entry === undefined || !entry.mode.startsWith("100")) return undefined;
  const blob = await objects(["cat-file", "blob", entry.oid], root);
  return blob.code === 0 ? blob.stdout : undefined;
}

/** The scope of the change from `base` to `head`, read from git objects only. */
export async function readScope(root: string, base: string, head: string): Promise<{ scope: Scope } | { problems: Problem[] }> {
  const commits = await scopeCommits(root, base, head);
  if ("problems" in commits) return commits;
  const diff = await objects(["diff", "--raw", "-z", "--no-renames", "--no-relative", "--ignore-submodules=none", commits.base, commits.head, "--"], root);
  const tree = await readTree(commits.head, root, TREE_TIMEOUT_MS);
  const files = "files" in tree ? tree.files : undefined;
  return {
    scope: decideScope({
      tableText: await tableOf(commits.base, root),
      headTableText: await tableOf(commits.head, root),
      changes: diff.code === 0 ? parseRawDiff(diff.stdout) : undefined,
      files,
    }),
  };
}
