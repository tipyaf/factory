import { createHash } from "node:crypto";
import type { BigIntStats } from "node:fs";
import { lstat, readdir, readFile, readlink } from "node:fs/promises";
import { unlisted, type DiskFile, type IndexEntry } from "../story/clean.ts";

/**
 * The files of a folder against its index (REQ-080), read from the disk by the program itself, names and contents as
 * bytes: no setting of the repository changes what is found. Paths hold the bytes, one character each.
 */
export interface DiskDifference {
  /** Tracked files whose type, executable bit or content is not that of the index. */
  readonly changed: readonly string[];
  /** Files and links that no entry of the index names. */
  readonly extra: readonly string[];
}

/** The bytes that a checkout would write for an entry, through the conversions of git; undefined when they cannot be asked. */
export type CheckedOut = (entry: IndexEntry) => Promise<Buffer | undefined>;

const identity = (info: BigIntStats): string => `${String(info.dev)}:${String(info.ino)}`;

const blobId = (content: Buffer, length: number): string =>
  createHash(length === 64 ? "sha256" : "sha1").update(`blob ${String(content.length)}\0`).update(content).digest("hex");

async function same(entry: IndexEntry, path: Buffer, info: BigIntStats, checkedOut: CheckedOut): Promise<boolean> {
  if (entry.mode === "120000") return info.isSymbolicLink() && blobId(await readlink(path, { encoding: "buffer" }), entry.blob.length) === entry.blob;
  if (!info.isFile() || ((info.mode & 0o100n) !== 0n) !== (entry.mode === "100755")) return false;
  const content = await readFile(path);
  if (blobId(content, entry.blob.length) === entry.blob) return true;
  return (await checkedOut(entry))?.equals(content) === true;
}

/** `skipped` names what the walk does not enter; a submodule and a `.git` entry below the root keep the folder by themselves. */
export async function compareWithDisk(folder: string, entries: readonly IndexEntry[], skipped: (path: string) => boolean, checkedOut: CheckedOut): Promise<DiskDifference> {
  const at = (path: string): Buffer => Buffer.concat([Buffer.from(`${folder}/`), Buffer.from(path, "latin1")]);
  const changed: string[] = [];
  const names = new Set<string>();
  const ids = new Set<string>();
  const submodules = new Set<string>();
  for (const entry of entries) {
    names.add(entry.path);
    if (entry.mode === "160000") {
      submodules.add(entry.path);
      continue;
    }
    const path = at(entry.path);
    const info = await lstat(path, { bigint: true }).catch((error: unknown) => {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "ENOENT" || code === "ENOTDIR") return undefined;
      throw error;
    });
    // a removed file: `git status` or the marks of the index name it, and nothing is lost with it
    if (info === undefined) continue;
    ids.add(identity(info));
    if (entry.stage !== 0 || !(await same(entry, path, info, checkedOut))) changed.push(entry.path);
  }
  const others: DiskFile[] = [];
  const walk = async (below: string): Promise<void> => {
    for (const found of await readdir(at(below), { withFileTypes: true, encoding: "buffer" })) {
      const name = found.name.toString("latin1");
      const path = below === "" ? name : `${below}/${name}`;
      const ownGit = below === "" ? name === ".git" : name.toLowerCase() === ".git";
      if (ownGit || submodules.has(path) || skipped(path)) continue;
      if (found.isDirectory()) await walk(path);
      else if (!names.has(path)) {
        const info = await lstat(at(path), { bigint: true });
        others.push({ path, id: identity(info), links: Number(info.nlink) });
      }
    }
  };
  await walk("");
  return { changed, extra: unlisted(others, names, ids) };
}
