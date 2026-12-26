import { constants } from "node:fs";
import { chmod, link, lstat, mkdir, open, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { memory, type PastJournal } from "../check/review-compare.ts";
import type { Fact } from "../check/review-run.ts";
import { folderProblems, keptNames, lockHolder, lockName, newestLock, readJournal, sha256, type Entry, type FolderFacts, type Kept } from "../check/review-journal.ts";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import { isEntry } from "./util.ts";

const JOURNAL = "journal.jsonl";

type Refused = { readonly problems: readonly Problem[] };

async function inWorkTree(folder: string): Promise<boolean> {
  if (await isEntry(join(folder, ".git"))) return true;
  return dirname(folder) !== folder && (await inWorkTree(dirname(folder)));
}

async function folderFacts(value: string | undefined): Promise<FolderFacts> {
  const absolute = value !== undefined && isAbsolute(value);
  // A trailing `/` or `/.` would make `lstat` follow a link.
  const path = absolute ? resolve(value) : "";
  const info = absolute ? await lstat(path).catch(() => undefined) : undefined;
  const kind = info === undefined ? "none" : info.isSymbolicLink() ? "link" : info.isDirectory() ? "folder" : "other";
  const inside = absolute && kind === "folder" && (await inWorkTree(await realpath(path)));
  return { value, absolute, kind, mode: info?.mode ?? 0, in_work_tree: inside };
}

/** The folder of the records. */
export async function recordsFolder(records: string | undefined): Promise<{ readonly folder: string } | Refused> {
  const problems = folderProblems(await folderFacts(records));
  return problems.length > 0 || records === undefined ? { problems } : { folder: resolve(records) };
}

/** The folder of one pull request in the folder of the records; it may not exist yet. */
export async function pullFolder(records: string | undefined, pr: number): Promise<{ readonly folder: string } | Refused> {
  const problems = folderProblems(await folderFacts(records));
  if (problems.length > 0 || records === undefined) return { problems };
  const folder = join(resolve(records), `pr-${String(pr)}`);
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

/** Takes the next lock file and returns its path; `undefined` when a process that runs holds the lock. */
async function takeLock(folder: string): Promise<string | undefined> {
  const newest = newestLock(await readdir(folder));
  if (newest !== undefined) {
    const holder = lockHolder(await readFile(join(folder, lockName(newest)), "utf8"));
    if (holder !== undefined && running(holder)) return undefined;
  }
  // No lock file is moved or removed, so one command only can make the next one.
  const lock = join(folder, lockName((newest ?? -1) + 1));
  const own = join(folder, `own-lock.${String(process.pid)}`);
  // A link gives the lock and its content at once.
  await writeFile(own, `${String(process.pid)}\n`, { mode: 0o600 });
  await chmod(own, 0o600);
  try {
    return await link(own, lock).then(() => lock, () => undefined);
  } finally {
    await rm(own, { force: true });
  }
}

/** Runs `write` as the only command that writes in `folder`; `REVIEW_BUSY` beside another one. */
export async function locked<T>(folder: string, write: () => Promise<T>): Promise<T | Refused> {
  await mkdir(folder, { mode: 0o700 }).catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  });
  await chmod(folder, 0o700);
  const lock = await takeLock(folder);
  if (lock === undefined) return { problems: [problem("REVIEW_BUSY", "another command writes for this pull request", 1)] };
  try {
    return await write();
  } finally {
    // An empty lock file is free.
    await writeFile(lock, "");
  }
}

export interface Journal {
  readonly folder: string;
  readonly entries: readonly Entry[];
  /** The bytes of each kept file that the journal names. */
  readonly files: ReadonlyMap<string, Uint8Array>;
  /** False when the last line lost its line end. */
  readonly ended: boolean;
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
  return { folder, entries: read.entries, files, ended: text === "" || text.endsWith("\n"), previous: last === undefined ? null : sha256(last) };
}

/** Writes a file beside the journal, over one that a stopped command left. */
export async function keep(folder: string, name: string, content: string | Uint8Array): Promise<Kept> {
  await writeKept(join(folder, name), content, constants.O_TRUNC);
  return { name, sha256: sha256(content) };
}

/** Adds one line to the journal, after the files that it names. */
export async function appendLine(journal: Journal, kind: Entry["kind"], fields: Readonly<Record<string, unknown>>): Promise<void> {
  const line = { format: 1, seq: journal.entries.length + 1, at: new Date().toISOString(), kind, previous: journal.previous, ...fields };
  await writeKept(join(journal.folder, JOURNAL), `${journal.ended ? "" : "\n"}${JSON.stringify(line)}\n`, constants.O_APPEND);
}

async function pastJournal(folder: string, pr: number): Promise<PastJournal> {
  const journal = await loadJournal(folder).catch(() => undefined);
  if (journal === undefined || "problems" in journal) return null;
  return { pr, records: journal.entries.flatMap((entry) => (entry.kind === "record" ? [{ at: entry.at, record: entry.content }] : [])) };
}

/** The memory of the journals of `records` about these files. */
export async function withdrawnFact(records: string, files: readonly string[], at: string): Promise<Fact & { readonly value: string }> {
  const journals: PastJournal[] = [];
  for (const entry of await readdir(records, { withFileTypes: true })) {
    const pr = /^pr-([1-9]\d*)$/.exec(entry.name)?.[1];
    if (pr !== undefined && entry.isDirectory()) journals.push(await pastJournal(join(records, entry.name), Number(pr)));
  }
  return memory(journals, files, at);
}

/** Writes a file of the records that is never replaced. */
export const keepNew = (path: string, content: string): Promise<void> => writeKept(path, content, constants.O_EXCL);
