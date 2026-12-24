import { ACCEPTED_LISTS, ACCEPTED_REASONS_FILE, acceptedProblems, type AcceptedResult } from "../check/accepted.ts";
import { treeEntries } from "../check/box-kernel.ts";
import type { Problem } from "../spec/read.ts";
import { objects, scopeCommits } from "./check-scope.ts";

/** The text of `path` in `commit`, `undefined` when absent; empty, which no form accepts, when it is no plain file or cannot be read. */
async function textAt(commit: string, path: string, root: string): Promise<string | undefined> {
  const listed = await objects(["ls-tree", "-z", "--full-tree", commit, "--", path], root);
  const entries = listed.code === 0 ? treeEntries(listed.stdout) : undefined;
  if (entries === undefined) return "";
  const [entry] = entries;
  if (entry === undefined) return undefined;
  if (!entry.mode.startsWith("100")) return "";
  const blob = await objects(["cat-file", "blob", entry.oid], root);
  return blob.code === 0 ? blob.stdout : "";
}

async function listsAt(commit: string, root: string): Promise<Map<string, string>> {
  const texts = new Map<string, string>();
  for (const path of ACCEPTED_LISTS) {
    const text = await textAt(commit, path, root);
    if (text !== undefined) texts.set(path, text);
  }
  return texts;
}

/** The accepted lists from `base` to `head`, read from git objects only; `commits` says why the two cannot be compared. */
export async function readAccepted(root: string, base: string, head: string): Promise<AcceptedResult | { commits: readonly Problem[] }> {
  const commits = await scopeCommits(root, base, head);
  if ("problems" in commits) return { commits: commits.problems };
  return acceptedProblems({
    base: await listsAt(commits.base, root),
    head: await listsAt(commits.head, root),
    reasons: await textAt(commits.head, ACCEPTED_REASONS_FILE, root),
  });
}
