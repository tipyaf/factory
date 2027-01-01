import { randomBytes } from "node:crypto";
import { constants, type Stats } from "node:fs";
import { lstat, mkdir, open, realpath, rmdir, stat, unlink, type FileHandle } from "node:fs/promises";
import { basename, dirname, join, relative } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { isRecordText, isTorn, recordRoot, staleHealLock, unchanged } from "../story/record-lines.ts";
import { folderVerdict } from "../story/schedule-lease.ts";

const QUIET_MS = 200;
const GIVE_UP_MS = 5000;
const CHUNK = 65_536;
const NEWLINE = 0x0a;
const COPY_FLAGS = constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW;

/** The bytes after the last newline, and where they start. */
async function readTail(handle: FileHandle, size: number): Promise<{ readonly start: number; readonly tail: Buffer }> {
  const parts: Buffer[] = [];
  let end = size;
  while (end > 0) {
    const from = Math.max(0, end - CHUNK);
    const chunk = Buffer.alloc(end - from);
    const { bytesRead } = await handle.read(chunk, 0, chunk.length, from);
    const read = chunk.subarray(0, bytesRead);
    const newline = read.lastIndexOf(NEWLINE);
    parts.unshift(read.subarray(newline + 1));
    if (newline !== -1) return { start: from + newline + 1, tail: Buffer.concat(parts) };
    end = from;
  }
  return { start: 0, tail: Buffer.concat(parts) };
}

/** Creates `.fx` and `.fx/torn` private, and refuses a link or a folder of another user at their place. */
async function tornFolder(root: string): Promise<string> {
  let folder = await realpath(root);
  for (const name of [".fx", "torn"]) {
    folder = join(folder, name);
    await mkdir(folder, { mode: 0o700 }).catch((error: unknown) => {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    });
    const info = await lstat(folder);
    const kind = info.isDirectory() ? "directory" : info.isSymbolicLink() ? "link" : "other";
    const verdict = folderVerdict({ kind, uid: info.uid, mode: info.mode & 0o7777 }, process.getuid?.() ?? info.uid);
    // A umask of 002 leaves `.fx` group-writable, as the command guard accepts; `torn` below it must be private.
    if (verdict !== "ok" && !(name === ".fx" && verdict === "writable")) throw new Error(`${folder} is not a safe folder (${verdict}): the torn line stays`);
  }
  return folder;
}

/** Runs `action` while this process alone may cut the file; false, and nothing run, when another one holds the lock. */
async function withHealLock(lock: string, action: () => Promise<boolean>): Promise<boolean> {
  try {
    await mkdir(lock, { mode: 0o700 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    const held = await stat(lock).catch(() => undefined);
    // Left by a process that was killed: the next look takes it.
    if (held !== undefined && staleHealLock(held.mtimeMs, Date.now())) await rmdir(lock).catch(() => undefined);
    return false;
  }
  try {
    return await action();
  } finally {
    await rmdir(lock).catch(() => undefined);
  }
}

/**
 * Copies the torn bytes aside, then cuts the file after its last newline; the message never holds the bytes.
 * False, and nothing cut, when the file is not as `seen` any more or another process is cutting it.
 */
async function cut(handle: FileHandle, path: string, seen: Stats): Promise<boolean> {
  const root = recordRoot(path, dirname(path));
  const folder = await tornFolder(root);
  return withHealLock(join(folder, `${basename(path)}.lock`), async () => {
    const { start, tail } = await readTail(handle, seen.size);
    const name = `${basename(path)}-${String(Date.now())}-${randomBytes(4).toString("hex")}`;
    const copy = await open(join(folder, name), COPY_FLAGS, 0o600);
    try {
      await copy.writeFile(tail);
      await copy.sync();
    } finally {
      await copy.close();
    }
    const before = Buffer.alloc(start);
    await handle.read(before, 0, start, 0);
    const line = before.reduce((count, byte) => (byte === NEWLINE ? count + 1 : count), 1);
    // The last look comes after the slow work: another command may have healed the file and added its record.
    if (!unchanged(seen, await handle.stat())) {
      await unlink(join(folder, name));
      return false;
    }
    await handle.truncate(start);
    process.stderr.write(`STATE_TORN_LINE ${relative(root, path)} line ${String(line)}: a cut write was set aside in .fx/torn/${name}\n`);
    return true;
  });
}

/** What to write at the end of the file so that the line is a record of its own, once a torn last line is set aside. */
async function healed(handle: FileHandle, path: string, line: string): Promise<string> {
  const deadline = Date.now() + GIVE_UP_MS;
  for (;;) {
    const seen = await handle.stat();
    const { tail } = await readTail(handle, seen.size);
    if (tail.length === 0) return line;
    if (isRecordText(tail.toString("utf8"))) return `\n${line}`;
    await sleep(QUIET_MS);
    const now = await handle.stat();
    if (unchanged(seen, now)) {
      const last = await readTail(handle, now.size);
      // A blank tail is no torn record: it only needs its newline.
      if (!isTorn(last.tail.toString("utf8"))) return `\n${line}`;
      if (await cut(handle, path, now)) return line;
    }
    if (Date.now() >= deadline) throw new Error(`${path} still changes and its last line is not whole: the record was not written`);
  }
}

/** Appends a line to a record file, after healing a last line that has no newline (REQ-074/S-5). */
export async function appendLine(path: string, line: string): Promise<void> {
  const handle = await open(path, "a+");
  try {
    // One write call, so that lines of two processes never mix: `appendFile` writes a long text in parts.
    const bytes = Buffer.from(await healed(handle, path, line));
    let written = 0;
    while (written < bytes.length) written += (await handle.write(bytes, written)).bytesWritten;
  } finally {
    await handle.close();
  }
}

/** Sets a torn last line of the record file aside, as `appendLine` does before it adds (REQ-074/S-6). */
export async function healFile(path: string): Promise<void> {
  const handle = await open(path, "r+");
  try {
    await healed(handle, path, "");
  } finally {
    await handle.close();
  }
}
