import type { BigIntStats } from "node:fs";
import { lstat, readdir } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { fingerprintText } from "../gate/fingerprint.ts";
import { git, gitFailure, gitOk } from "../git/git.ts";
import { foldedName, foldersOf } from "../story/steps.ts";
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
 * Those of `paths` at which nothing stands in the worktree itself: what a link on the way leads to has another place. A folder
 * counts as standing there: that of a submodule, but also one whose name differs by letter case only, on a disk that ignores it.
 */
export async function absentFrom(worktree: string, paths: readonly string[]): Promise<string[]> {
  const isThere = async (path: string): Promise<boolean> => {
    for (const folder of foldersOf(path)) if (!(await lstat(join(worktree, folder)).then((info) => info.isDirectory(), () => false))) return false;
    return lstat(join(worktree, path)).then(() => true, () => false);
  };
  const absent: string[] = [];
  for (const path of paths) if (!(await isThere(path))) absent.push(path);
  return absent;
}

/** Two paths of one file: `other` is a name git tracks, `path` one that it read from the disk. */
type SameFile = (path: string, other: string) => Promise<boolean>;

function sameFileIn(worktree: string): SameFile {
  const links = new Map<string, Promise<boolean>>();
  const statOf = (path: string): Promise<BigIntStats | undefined> => lstat(join(worktree, path), { bigint: true }).catch(() => undefined);
  const isLink = (folder: string): Promise<boolean> => {
    const known = links.get(folder) ?? statOf(folder).then((info) => info?.isSymbolicLink() === true);
    links.set(folder, known);
    return known;
  };
  const isOne = async (path: string, other: string): Promise<BigIntStats | undefined> => {
    const [one, two] = await Promise.all([statOf(path), statOf(other)]);
    return one !== undefined && one.ino === two?.ino && one.dev === two.dev ? one : undefined;
  };
  return async (path, other) => {
    const info = await isOne(path, other);
    if (info === undefined) return false;
    // Through a link, a name that is gone leads to a file that has another place.
    for (const folder of foldersOf(other)) if (await isLink(folder)) return false;
    if (info.nlink === 1n) return true;
    // Hard links: two names in one folder can be one file. They are one name when the folder has only one of that form.
    if ((await isOne(dirname(path), dirname(other))) === undefined) return false;
    // Names of one composed form are one name on every disk that takes two spellings for one: only then the case matters.
    const form = path.normalize("NFC") === other.normalize("NFC") ? (entry: string): string => entry.normalize("NFC") : foldedName;
    const name = form(basename(path));
    return (await readdir(join(worktree, dirname(path)))).filter((entry) => form(entry) === name).length === 1;
  };
}

/** The paths of an index, as text; `env` can name another index than that of the worktree. */
export const trackedPaths = (worktree: string, env: Readonly<Record<string, string>> = {}): Promise<string[]> => listed(["ls-files", "--cached", "-z"], worktree, env);

/**
 * Those of `paths` that are a file of `tracked` under another spelling. On macOS git composes the letters of a name that it
 * reads from the disk: it shows a tracked file whose name has a decomposed letter as a new one. The disk decides: where the
 * two spellings are two files, neither is the other. A tracked file can be missing here, so this alone may not decide that one
 * is deleted.
 */
export async function trackedOtherwise(worktree: string, paths: readonly string[], tracked: readonly string[]): Promise<Set<string>> {
  const names = new Set(tracked);
  const spelled = new Map<string, string[]>();
  for (const path of names) {
    const name = foldedName(path);
    const known = spelled.get(name);
    if (known === undefined) spelled.set(name, [path]);
    else known.push(path);
  }
  const sameFile = sameFileIn(worktree);
  const same = new Set<string>();
  for (const path of paths) {
    if (names.has(path)) continue;
    for (const other of spelled.get(foldedName(path)) ?? []) if (await sameFile(path, other)) same.add(path);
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
