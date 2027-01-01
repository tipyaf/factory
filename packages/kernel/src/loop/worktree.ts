import { fingerprintText } from "../gate/fingerprint.ts";
import { git, gitFailure, gitOk } from "../git/git.ts";
import { entriesInside } from "./inside.ts";

/** The entries git lists, each ended by a NUL: a name may start or end with a space. */
export async function listed(args: readonly string[], worktree: string, env: Readonly<Record<string, string>> = {}, encoding: BufferEncoding = "utf8"): Promise<string[]> {
  const result = await git(args, worktree, env, undefined, encoding);
  if (result.code !== 0) throw new Error(`git ${args.join(" ")} failed: ${gitFailure(result)}`);
  return result.stdout.split("\0").filter((entry) => entry !== "");
}

/**
 * The options with which git takes the names of the worktree as its index has them. On macOS git composes the letters of a
 * name of the disk: it takes a tracked file whose name has a decomposed letter for a new one, which its clean deletes.
 */
export async function storedNames(worktree: string): Promise<string[]> {
  const tracked = await listed(["ls-files", "--cached", "-z"], worktree);
  return tracked.some((path) => path !== path.normalize("NFC")) ? ["-c", "core.precomposeunicode=false"] : [];
}

/** Paths changed in the worktree since its last commit, untracked files included. A failure of git is never "no change". */
export async function changedFiles(worktree: string, options: { readonly renames?: boolean; readonly names?: readonly string[] } = {}): Promise<string[]> {
  const renames = options.renames === false ? ["--no-renames"] : [];
  const paths: string[] = [];
  const entries = await listed([...(options.names ?? []), "status", "--porcelain=v1", "-uall", "-z", ...renames], worktree);
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index] ?? "";
    paths.push(entry.slice(3));
    if (entry.startsWith("R") || entry.startsWith("C")) index += 1;
  }
  return paths.sort();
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
