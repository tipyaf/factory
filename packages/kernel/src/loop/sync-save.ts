import { lstat, mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { processFacts } from "../engine/live-files.ts";
import { healFile } from "../state/torn.ts";
import { isStateFile, withMissingLines } from "../story/sync.ts";
import { git } from "../git/git.ts";
import { livingHolders } from "./schedule-children.ts";
import { processAlive } from "./schedule-ports.ts";

/** The private folder of a sync under way: what it is about to replace, and who runs it (REQ-074/S-6). */
const FOLDER = ".fx/sync";
const FILES = `${FOLDER}/files`;
const OWNER = `${FOLDER}/owner.json`;

export type SyncFolder = { readonly state: "none" } | { readonly state: "dead" } | { readonly state: "running"; readonly pid: number };

export const isRecordFile = (path: string): boolean => isStateFile(path) && path.endsWith(".jsonl");

/** Records are text; any other file is read byte for byte, so that other bytes never look like the same text. */
export const encodingOf = (path: string): "utf8" | "latin1" => (isRecordFile(path) ? "utf8" : "latin1");

export const readIfAny = (path: string, encoding: BufferEncoding): Promise<string | undefined> =>
  readFile(path, encoding).catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  });

export async function headText(root: string, revision: string, path: string): Promise<string | undefined> {
  const result = await git(["show", `${revision}:${path}`], root, {}, undefined, encodingOf(path));
  return result.code === 0 ? result.stdout : undefined;
}

async function writeRenamed(path: string, text: string, encoding: BufferEncoding = "utf8"): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const temporary = `${path}.${String(process.pid)}.tmp`;
  await writeFile(temporary, text, { encoding, mode: 0o600 });
  await rename(temporary, path);
}

async function ownerText(): Promise<string> {
  const { start } = (await processFacts())(process.pid);
  return JSON.stringify({ pid: process.pid, ...(start === null ? {} : { start }) });
}

function ownerOf(text: string): { readonly pid: number; readonly start?: string } | undefined {
  try {
    const { pid, start } = JSON.parse(text) as { readonly pid?: unknown; readonly start?: unknown };
    if (typeof pid !== "number" || !Number.isInteger(pid) || pid <= 0) return undefined;
    return { pid, ...(typeof start === "string" ? { start } : {}) };
  } catch {
    return undefined;
  }
}

export async function syncFolder(root: string): Promise<SyncFolder> {
  const info = await lstat(join(root, FOLDER)).catch(() => undefined);
  if (info === undefined) return { state: "none" };
  if (!info.isDirectory() || info.uid !== (process.getuid?.() ?? info.uid)) throw new Error(`${FOLDER} is not a folder of this user`);
  const owner = ownerOf((await readIfAny(join(root, OWNER), "utf8")) ?? "");
  if (owner === undefined || owner.pid === process.pid) return { state: "dead" };
  const [living] = await livingHolders([owner], processAlive);
  return living === undefined ? { state: "dead" } : { state: "running", pid: living.pid };
}

/** Creates the folder with its owner in one step; false when another one is there. */
export async function claimSync(root: string): Promise<boolean> {
  const temporary = join(root, `${FOLDER}.${String(process.pid)}`);
  await rm(temporary, { recursive: true, force: true });
  await mkdir(join(root, ".fx"), { mode: 0o700, recursive: true });
  await mkdir(temporary, { mode: 0o700 });
  await writeFile(join(temporary, "owner.json"), await ownerText(), { mode: 0o600 });
  try {
    await rename(temporary, join(root, FOLDER));
    return true;
  } catch (error) {
    await rm(temporary, { recursive: true, force: true });
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOTEMPTY" || code === "EEXIST") return false;
    throw error;
  }
}

export async function saveFile(root: string, path: string, text: string): Promise<void> {
  await writeRenamed(join(root, FILES, path), text, encodingOf(path));
}

export async function removeSync(root: string): Promise<void> {
  await rm(join(root, FOLDER), { recursive: true, force: true });
}

/** Sets the torn last line of each record file aside. */
export async function healRecords(root: string): Promise<void> {
  const folder = ".factory/state";
  const names = await readdir(join(root, folder), { withFileTypes: true }).catch(() => []);
  for (const entry of names) {
    if (entry.isFile() && isRecordFile(`${folder}/${entry.name}`)) await healFile(join(root, folder, entry.name));
  }
}

async function savedPaths(root: string): Promise<string[]> {
  const base = join(root, FILES);
  const entries = await readdir(base, { recursive: true, withFileTypes: true }).catch(() => []);
  return entries
    .filter((entry) => entry.isFile() && !entry.name.endsWith(".tmp"))
    .map((entry) => relative(base, join(entry.parentPath, entry.name)))
    .sort();
}

/** Puts back what a sync that did not finish saved, then removes its folder; only for a folder whose owner is dead. */
export async function restoreSync(root: string): Promise<void> {
  await writeRenamed(join(root, OWNER), await ownerText());
  await healRecords(root);
  for (const path of await savedPaths(root)) {
    const saved = await readFile(join(root, FILES, path), encodingOf(path));
    const current = await readIfAny(join(root, path), encodingOf(path));
    let text: string | undefined;
    if (isRecordFile(path)) text = current === undefined ? saved : withMissingLines(current, saved);
    else if (current === undefined || current === (await headText(root, "HEAD", path))) text = saved;
    if (text === undefined || text === current) continue;
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text, encodingOf(path));
  }
  await removeSync(root);
}
