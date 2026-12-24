import { constants } from "node:fs";
import { chmod, link, lstat, mkdir, open, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join } from "node:path";
import { folderProblems, keptNames, lockHolder, readJournal, sha256, type Entry, type FolderFacts, type Kept } from "../check/review-journal.ts";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import { isEntry } from "./util.ts";

const JOURNAL = "journal.jsonl";
const LOCK = "lock";

type Refused = { readonly problems: readonly Problem[] };

async function inWorkTree(folder: string): Promise<boolean> {
  if (await isEntry(join(folder, ".git"))) return true;
  return dirname(folder) !== folder && (await inWorkTree(dirname(folder)));
}

async function folderFacts(value: string | undefined): Promise<FolderFacts> {
  const absolute = value !== undefined && isAbsolute(value);
  const info = absolute ? await lstat(value).catch(() => undefined) : undefined;
  const kind = info === undefined ? "none" : info.isSymbolicLink() ? "link" : info.isDirectory() ? "folder" : "other";
  const inside = absolute && kind === "folder" && (await inWorkTree(await realpath(value)));
  return { value, absolute, kind, mode: info?.mode ?? 0, in_work_tree: inside };
}

/** The folder of one pull request in the folder of the records; it may not exist yet. */
export async function pullFolder(records: string | undefined, pr: number): Promise<{ readonly folder: string } | Refused> {
  const problems = folderProblems(await folderFacts(records));
  if (problems.length > 0 || records === undefined) return { problems };
  const folder = join(records, `pr-${String(pr)}`);
  const info = await lstat(folder).catch(() => undefined);
  if (info !== undefined && !info.isDirectory()) return { problems: [problem("REVIEW_RECORDS_FOLDER", `${folder} is not a folder`, 1)] };
  return { folder };
}

async function writeKept(path: string, content: string | Uint8Array, flags: number): Promise<void> {
  const handle = await open(path, constants.O_WRONLY | constants.O_CREAT | constants.O_NOFOLLOW | flags, 0o600);
  try {
    await handle.chmod(0o600);
    await handle.writeFile(content);
    await handle.sync();
  } finally {
    await handle.close();
  }
}

function running(holder: number): boolean {
  try {
    process.kill(holder, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** Takes the lock; false when a process that runs holds it. */
async function takeLock(folder: string): Promise<boolean> {
  const lock = join(folder, LOCK);
  const own = `${lock}.${String(process.pid)}`;
  const stale = `${own}.stale`;
  // A link gives the lock and its content at once.
  await writeFile(own, `${String(process.pid)}\n`, { mode: 0o600 });
  await chmod(own, 0o600);
  const taken = (): Promise<boolean> => link(own, lock).then(() => true, () => false);
  try {
    if (await taken()) return true;
    const held = await readFile(lock, "utf8").catch(() => "");
    const holder = lockHolder(held);
    if (holder !== undefined && running(holder)) return false;
    if (!(await rename(lock, stale).then(() => true, () => false))) return await taken();
    if ((await readFile(stale, "utf8")) !== held) {
      // Another command took the stale lock over first: give its lock back.
      await link(stale, lock).catch(() => undefined);
      return false;
    }
    return await taken();
  } finally {
    await rm(own, { force: true });
    await rm(stale, { force: true });
  }
}

/** Runs `write` as the only command that writes in `folder`; `REVIEW_BUSY` beside another one. */
export async function locked<T>(folder: string, write: () => Promise<T>): Promise<T | Refused> {
  await mkdir(folder, { mode: 0o700 }).catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  });
  await chmod(folder, 0o700);
  if (!(await takeLock(folder))) return { problems: [problem("REVIEW_BUSY", "another command writes for this pull request", 1)] };
  try {
    return await write();
  } finally {
    await rm(join(folder, LOCK), { force: true });
  }
}

export interface Journal {
  readonly folder: string;
  readonly entries: readonly Entry[];
  /** The bytes of each kept file that the journal names. */
  readonly files: ReadonlyMap<string, Uint8Array>;
  /** The sha256 of the last line. */
  readonly previous: string | null;
}

export async function loadJournal(folder: string): Promise<Journal | Refused> {
  const text = await readFile(join(folder, JOURNAL), "utf8").catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "";
    throw error;
  });
  const files = new Map<string, Uint8Array>();
  for (const name of keptNames(text)) {
    const bytes = await readFile(join(folder, name)).catch(() => undefined);
    if (bytes !== undefined) files.set(name, bytes);
  }
  const read = readJournal(text, files);
  if ("problems" in read) return read;
  const last = text.split("\n").filter((line) => line !== "").at(-1);
  return { folder, entries: read.entries, files, previous: last === undefined ? null : sha256(last) };
}

/** Writes a file beside the journal, over one that a stopped command left. */
export async function keep(folder: string, name: string, content: string | Uint8Array): Promise<Kept> {
  await writeKept(join(folder, name), content, constants.O_TRUNC);
  return { name, sha256: sha256(content) };
}

/** Adds one line to the journal, after the files that it names. */
export async function appendLine(journal: Journal, kind: Entry["kind"], fields: Readonly<Record<string, unknown>>): Promise<void> {
  const line = { format: 1, seq: journal.entries.length + 1, at: new Date().toISOString(), kind, previous: journal.previous, ...fields };
  await writeKept(join(journal.folder, JOURNAL), `${JSON.stringify(line)}\n`, constants.O_APPEND);
}
