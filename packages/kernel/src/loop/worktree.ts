import { fingerprintText } from "../gate/fingerprint.ts";
import { git, gitOk } from "../git/git.ts";
import { entriesInside } from "./inside.ts";

/** Paths changed in the worktree since its last commit, untracked files included. */
export async function changedFiles(worktree: string, options: { readonly renames?: boolean } = {}): Promise<string[]> {
  const renames = options.renames === false ? ["--no-renames"] : [];
  const output = (await git(["status", "--porcelain=v1", "-uall", "-z", ...renames], worktree)).stdout;
  const paths: string[] = [];
  const entries = output.split("\0").filter((entry) => entry !== "");
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index] ?? "";
    paths.push(entry.slice(3));
    if (entry.startsWith("R") || entry.startsWith("C")) index += 1;
  }
  return paths.sort();
}

/** Throws away every uncommitted change; returns the paths that were changed. `beforeClean` runs once the ignore files are those of HEAD. */
export async function discardChanges(worktree: string, beforeClean?: () => Promise<void>): Promise<string[]> {
  const paths = await changedFiles(worktree);
  await gitOk(["reset", "--hard", "--quiet"], worktree);
  await beforeClean?.();
  await gitOk(["clean", "-fd", "--quiet"], worktree);
  return paths;
}

/** Files of a folder known to git (tracked or untracked, not ignored), relative to the worktree. */
export async function filesUnder(worktree: string, folder: string): Promise<string[]> {
  const output = await gitOk(["ls-files", "--cached", "--others", "--exclude-standard", "--deduplicate", "-z", "--", folder], worktree);
  return output.split("\0").filter((path) => path !== "").sort();
}

/** The fingerprint of a link, from its own text and never its target's content: no file has the same one. */
export function fingerprintLink(target: string): string {
  return `link:${fingerprintText(target)}`;
}

/** The fingerprint of each path that is a regular file or a link of the worktree; a link is never followed. */
export async function fingerprintFiles(worktree: string, paths: readonly string[]): Promise<Record<string, string>> {
  const fingerprints: Record<string, string> = {};
  for (const [index, entry] of (await entriesInside(worktree, paths)).entries()) {
    const path = paths[index] ?? "";
    if (entry.kind === "file") fingerprints[path] = fingerprintText(entry.bytes.toString("utf8"));
    else if (entry.kind === "link") fingerprints[path] = fingerprintLink(entry.target);
  }
  return fingerprints;
}

export async function commitAll(worktree: string, message: string): Promise<void> {
  await gitOk(["add", "-A"], worktree);
  await gitOk(["commit", "--quiet", "--no-verify", "-m", message], worktree);
}
