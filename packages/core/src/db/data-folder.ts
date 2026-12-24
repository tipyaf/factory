import { lstatSync, mkdirSync, type Stats } from "node:fs";
import { dirname, join } from "node:path";
import type { DataPathEntry, DataPathFacts } from "../rules/data-path.ts";
import type { EntryFacts } from "../rules/socket.ts";

export const DATABASE_FILE = "factory.db";

export function lstat(path: string): Stats | undefined {
  try {
    return lstatSync(path, { throwIfNoEntry: false });
  } catch (error) {
    // A parent that is a file or a looping link: there is no entry to read, and the link itself is reported.
    if (error instanceof Error && "code" in error && (error.code === "ENOTDIR" || error.code === "ELOOP")) return undefined;
    throw error;
  }
}

export function readEntry(path: string): EntryFacts | null {
  const stats = lstat(path);
  if (stats === undefined) return null;
  const kind = stats.isSocket() ? "socket" : stats.isFile() ? "file" : stats.isSymbolicLink() ? "link" : "other";
  return { path, kind, mode: stats.mode & 0o777, links: stats.nlink };
}

function entryOf(name: DataPathEntry["name"], path: string): DataPathEntry[] {
  const stats = lstat(path);
  if (stats === undefined) return [];
  const kind = stats.isDirectory() ? "folder" : stats.isFile() ? "file" : "other";
  return [{ name, path, kind, mode: stats.mode & 0o777, links: stats.nlink }];
}

function linksDownTo(path: string): string[] {
  const parts = path.split("/");
  return parts
    .map((_, index) => parts.slice(0, index + 1).join("/"))
    .filter((prefix) => prefix !== "" && lstat(prefix)?.isSymbolicLink() === true);
}

function gitFolderAbove(folder: string): string | null {
  for (let current = folder; ; current = dirname(current)) {
    if (lstat(join(current, ".git")) !== undefined) return current;
    if (dirname(current) === current) return null;
  }
}

export function readDataPath(folder: string, home: string): DataPathFacts {
  const database = `${folder}/${DATABASE_FILE}`;
  // The side files are read before the database: a process opening now never shows one without its database.
  const entries = [
    ...entryOf("folder", folder),
    ...entryOf("wal", `${database}-wal`),
    ...entryOf("shm", `${database}-shm`),
    ...entryOf("database", database),
  ];
  return { folder, home, links: linksDownTo(database), gitAbove: gitFolderAbove(folder), entries };
}

export function sizeOf(path: string): number {
  return lstat(path)?.size ?? 0;
}

export function createPrivate(folder: string): void {
  mkdirSync(folder, { recursive: true, mode: 0o700 });
}
