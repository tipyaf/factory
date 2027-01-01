import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { fingerprintText } from "../gate/fingerprint.ts";
import { git, gitFailure, gitOk } from "../git/git.ts";
import { foldedName } from "../story/steps.ts";
import { entriesInside } from "./inside.ts";

/** The entries git lists, each ended by a NUL: a name may start or end with a space. */
export async function listed(args: readonly string[], worktree: string, env: Readonly<Record<string, string>> = {}, encoding: BufferEncoding = "utf8"): Promise<string[]> {
  const result = await git(args, worktree, env, undefined, encoding);
  if (result.code !== 0) throw new Error(`git ${args.join(" ")} failed: ${gitFailure(result)}`);
  return result.stdout.split("\0").filter((entry) => entry !== "");
}

/** Paths changed in the worktree since its last commit, untracked files included. A failure of git is never "no change". */
export async function changedFiles(worktree: string, options: { readonly renames?: boolean } = {}): Promise<string[]> {
  const renames = options.renames === false ? ["--no-renames"] : [];
  const paths: string[] = [];
  const entries = await listed(["status", "--porcelain=v1", "-uall", "-z", ...renames], worktree);
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index] ?? "";
    paths.push(entry.slice(3));
    if (entry.startsWith("R") || entry.startsWith("C")) index += 1;
  }
  return paths.sort();
}

/**
 * Those of `paths` that are a tracked file under another spelling. On macOS git composes the letters of a name that it
 * reads from the disk: it shows a tracked file whose name has a decomposed letter as a new one. The disk decides: where the
 * two spellings are two files, neither is the other. A file with hard links is never one of them, since two names can be
 * one file there. So nothing may be lost for a name that is missing here. `env` can name another index.
 */
export async function trackedOtherwise(worktree: string, paths: readonly string[], env: Readonly<Record<string, string>> = {}): Promise<Set<string>> {
  if (paths.length === 0) return new Set();
  const tracked = await listed(["ls-files", "--cached", "-z"], worktree, env);
  const names = new Set(tracked);
  const spelled = new Map(tracked.map((path) => [foldedName(path), path]));
  const same = new Set<string>();
  for (const path of paths) {
    const other = spelled.get(foldedName(path));
    if (other === undefined || names.has(path)) continue;
    const [one, two] = await Promise.all([path, other].map((name) => lstat(join(worktree, name), { bigint: true }).catch(() => undefined)));
    if (one?.nlink === 1n && one.ino === two?.ino && one.dev === two.dev) same.add(path);
  }
  return same;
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
