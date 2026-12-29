import { constants, rmdirSync, unlinkSync, type Stats } from "node:fs";
import { lstat, mkdir, open, unlink, type FileHandle } from "node:fs/promises";
import { join } from "node:path";
import { SCHEDULED_BY_ENV } from "../story/schedule-stop.ts";
import { fileVerdict, folderVerdict, type FileEntry, type FolderEntry } from "../story/schedule-lease.ts";
import { commandText, guardVerdict, isGuarded, syncVerdict, type GuardProblem, type GuardView, type LeftChildren } from "../story/schedule-guard.ts";
import { processFacts } from "../engine/live-files.ts";
import { livingHolders, readChildrenFile } from "./schedule-children.ts";
import { processAlive, realChildAlive } from "./schedule-ports.ts";
import { O_NOFOLLOW_ANY, readLease, retryOnMissingFolder } from "./schedule-lock.ts";
import { noFollowAnySupported } from "./spec-stage.ts";
import { syncFolder } from "./sync-save.ts";

const LEASE_FILE = ".fx/scheduler/lease.json";
const CHILDREN_FILE = ".fx/scheduler/children.json";
const FOLDERS = [".fx", ".fx/scheduler", ".fx/scheduler/commands"];
const CREATE_FLAGS = constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | O_NOFOLLOW_ANY;

type LeaseReader = (root: string) => Promise<GuardView>;

/** The file this process registered, removed by `release`. */
let registeredPath: string | undefined;
/** The folders this process created, deepest last; `cleanup` removes them again when they are empty. */
const createdFolders: string[] = [];

function codeOf(error: unknown): string | undefined {
  return (error as NodeJS.ErrnoException).code;
}

function entryOf(info: Stats): FolderEntry & FileEntry {
  const kind = info.isFile() ? "file" : info.isDirectory() ? "directory" : info.isSymbolicLink() ? "link" : "other";
  return { kind, uid: info.uid, mode: info.mode & 0o7777, nlink: info.nlink, dev: info.dev, ino: info.ino };
}

async function lstatIfAny(path: string): Promise<Stats | undefined> {
  try {
    return await lstat(path);
  } catch (error) {
    if (codeOf(error) === "ENOENT" || codeOf(error) === "ENOTDIR") return undefined;
    throw error;
  }
}

/** Creates the three folders private when missing and judges each one; throws when one is not safe. */
async function prepareFolders(root: string, uid: number): Promise<void> {
  for (const rel of FOLDERS) {
    const path = join(root, rel);
    let info = await lstatIfAny(path);
    if (info === undefined) {
      try {
        await mkdir(path, { mode: 0o700 });
        createdFolders.push(path);
      } catch (error) {
        if (codeOf(error) !== "EEXIST") throw error;
      }
      info = await lstat(path);
    }
    const verdict = folderVerdict(entryOf(info), uid);
    // `.fx` is shared with the verifier's files, which a umask of 002 leaves group-writable; the two folders below it are ours.
    if (verdict !== "ok" && !(rel === FOLDERS[0] && verdict === "writable")) {
      throw new Error(`${rel} is not safe for the scheduler's command files (${verdict})`);
    }
  }
}

/** Creates the empty file of this process, which must not exist, in folders judged just before. */
async function createOwnFile(root: string, path: string, uid: number): Promise<FileHandle> {
  await prepareFolders(root, uid);
  if ((await lstatIfAny(path)) !== undefined) await unlink(path);
  return open(path, CREATE_FLAGS, 0o600);
}

async function register(root: string, name: string, args: readonly string[], scheduled: boolean): Promise<void> {
  const uid = process.getuid?.() ?? 0;
  const path = join(root, FOLDERS[2] ?? "", `${String(process.pid)}.json`);
  // Read before the file is created, which keeps the time it stays empty short.
  const { start } = (await processFacts())(process.pid);
  // Created and then filled: the scheduler's listing reads an empty entry as a command that is starting.
  const handle = await retryOnMissingFolder(() => createOwnFile(root, path, uid));
  registeredPath = path;
  try {
    const verdict = fileVerdict(entryOf(await handle.stat()), uid);
    if (verdict !== "ok") throw new Error(`${path} is not safe (${verdict})`);
    const entry = { pid: process.pid, startedAt: new Date().toISOString(), command: commandText(name, args), scheduled, ...(start === null ? {} : { start }) };
    await handle.writeFile(JSON.stringify(entry));
  } catch (error) {
    release();
    throw error;
  } finally {
    await handle.close().catch(() => undefined);
  }
}

/** Removes the file this process registered; safe to call when there is none, and from an `exit` handler. */
export function release(): void {
  if (registeredPath === undefined) return;
  const path = registeredPath;
  registeredPath = undefined;
  try {
    unlinkSync(path);
  } catch {
    // already gone
  }
}

/** `release`, and the folders this process created when they are empty: for the end of the process, so that a command leaves nothing in a repository that never ran a scheduler. */
export function cleanup(): void {
  release();
  // A retry records a folder it creates again: each one once, the deepest first.
  for (const path of [...new Set(createdFolders.splice(0))].sort((a, b) => b.length - a.length)) {
    try {
      rmdirSync(path);
    } catch {
      // not empty, or already gone
    }
  }
}

/** The listed children that still live; `refused` when `children.json` is there and cannot be trusted. */
async function leftChildren(root: string): Promise<{ readonly left?: LeftChildren; readonly refused?: GuardProblem[] }> {
  if ((await lstatIfAny(join(root, CHILDREN_FILE))) === undefined) return {};
  const read = readChildrenFile(root, process.getuid?.() ?? 0);
  if ("problem" in read) {
    const { code, message } = read.problem;
    return { refused: [{ path: CHILDREN_FILE, line: 1, code, message }] };
  }
  const living = await livingHolders(read.children, realChildAlive(process.argv[1] ?? ""), processFacts, processAlive);
  return { left: { token: read.token, living } };
}

/**
 * Reads the scheduler's token from `env` and deletes it, registers a guarded command, and then reads the lease (the
 * order of FIX-97); the problems that refuse the command, none to let it run. A refused command is unregistered.
 */
export async function guardCommand(
  root: string,
  name: string,
  args: readonly string[],
  env: NodeJS.ProcessEnv,
  readLeaseView: LeaseReader = (dir) => readLease(dir),
): Promise<GuardProblem[]> {
  const token = env[SCHEDULED_BY_ENV];
  Reflect.deleteProperty(env, SCHEDULED_BY_ENV);
  if (!isGuarded(name, args)) return [];
  if (token === undefined) {
    const unfinished = syncVerdict({ name, args, state: (await syncFolder(root)).state });
    if (unfinished.length > 0) return unfinished;
  }
  if (!(await noFollowAnySupported())) {
    if ((await lstatIfAny(join(root, LEASE_FILE))) === undefined) return [];
    return guardVerdict({ view: await readLeaseView(root), token });
  }
  await register(root, name, args, token !== undefined && token !== "");
  try {
    let view = await readLeaseView(root);
    // A `.fx` left group-writable refuses every read of the lease; with no lease file there is no scheduler to guard against.
    if (view.kind === "unsafe" && (await lstatIfAny(join(root, LEASE_FILE))) === undefined) view = { kind: "none" };
    const children = view.kind === "none" || view.kind === "stale" ? await leftChildren(root) : {};
    const problems = children.refused ?? guardVerdict({ view, token, left: children.left });
    if (problems.length > 0) release();
    return problems;
  } catch (error) {
    release();
    throw error;
  }
}
