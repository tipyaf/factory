import { constants } from "node:fs";
import { lstat, open, readFile, realpath, rename, rm, type FileHandle } from "node:fs/promises";
import { basename, resolve } from "node:path";
import { archiveName, keptContent, splitLog, targetRefusal, type LogSplit, type LogTarget } from "../story/clean-log.ts";

export type MoveResult =
  | { readonly ok: true; readonly archive: string | null } // null: no entry is old enough, nothing was written
  | { readonly ok: false; readonly reason: string }; // CLEAN_LOG_REFUSED

export type LogRead =
  | { readonly ok: true; readonly split: LogSplit; readonly mode: number }
  | { readonly ok: false; readonly reason: string };

// One character per byte, so that a log that is not UTF-8 keeps every byte.
const BYTES = "latin1";

const APPEND_NO_LINK = constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT | constants.O_NOFOLLOW;

async function statOf(path: string): Promise<{ readonly kind: LogTarget["kind"]; readonly mode: number }> {
  try {
    const found = await lstat(path);
    const kind = found.isSymbolicLink() ? "link" : found.isFile() ? "file" : "other";
    return { kind, mode: found.mode & 0o7777 };
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code === "ENOENT" || code === "ENOTDIR") return { kind: "missing", mode: 0 };
    throw error;
  }
}

/** The split of the log, without writing anything. */
export async function readLog(input: { readonly file: string; readonly now: string; readonly keepDays: number }): Promise<LogRead> {
  const { kind, mode } = await statOf(input.file);
  const paths = [resolve(input.file), ...(kind === "file" ? [await realpath(input.file)] : [])];
  const reason = targetRefusal({ kind, paths });
  if (reason !== undefined) return { ok: false, reason };
  const split = splitLog(await readFile(input.file, BYTES), input.now, input.keepDays);
  return split === null ? { ok: false, reason: "the file has no entry" } : { ok: true, split, mode };
}

/** Renames the file to the archive; false when that name is taken. */
async function renameToArchive(file: string, archive: string): Promise<boolean> {
  // `rename` replaces what is there, so the name is first taken by an exclusive create
  try {
    await (await open(archive, "wx")).close();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") return false;
    throw error;
  }
  try {
    await rename(file, archive);
  } catch (error) {
    await rm(archive);
    throw error;
  }
  return true;
}

// One write where the system allows it: `writeFile` splits a large content, and another append could land inside an entry.
async function appendWhole(handle: FileHandle, content: Buffer): Promise<void> {
  for (let done = 0; done < content.length; ) done += (await handle.write(content, done)).bytesWritten;
}

/** `afterRename` runs between the rename and the write; the command gives none. */
export async function moveLog(input: {
  readonly file: string;
  readonly now: string;
  readonly keepDays: number;
  readonly afterRename?: () => Promise<void>;
}): Promise<MoveResult> {
  const { file, now, keepDays } = input;
  const read = await readLog(input);
  if (!read.ok) return read;
  if (read.split.counts.old === 0) return { ok: true, archive: null };
  const archive = archiveName(file, now);
  if (!(await renameToArchive(file, archive))) return { ok: false, reason: `the archive ${archive} is already there` };
  await input.afterRename?.();
  const name = Buffer.from(basename(archive)).toString(BYTES);
  const content = keptContent(await readFile(archive, BYTES), name, now, keepDays);
  // appending keeps the lines of a writer that made the file again
  let handle: FileHandle;
  try {
    handle = await open(file, APPEND_NO_LINK, read.mode);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ELOOP") throw error;
    return { ok: false, reason: `a link was made at the path meanwhile; every entry is in ${archive}` };
  }
  try {
    await handle.chmod(read.mode);
    await appendWhole(handle, Buffer.from(content, BYTES));
  } finally {
    await handle.close();
  }
  return { ok: true, archive };
}
