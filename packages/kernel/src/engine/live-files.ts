import { constants } from "node:fs";
import { lstat, mkdir, open, readdir, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import { liveFolderProblem, liveState, MAX_LIVE_BYTES, parseLiveRun, type LiveRun, type LiveState, type ProcessFact } from "../story/live-run.ts";
import { readProcesses } from "./process.ts";

const FOLDERS = [".fx", ".fx/live"] as const;
const READ_FLAGS = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;

const codeOf = (error: unknown): string | undefined => (error as NodeJS.ErrnoException).code;

const fileOf = (root: string, name: string): string => join(root, FOLDERS[1], `${name}.json`);

const writeFailed = (error: unknown): Problem => problem("LIVE_WRITE", `the live file of the run cannot be written (${codeOf(error) ?? "unknown error"})`, 1);

/** Judges `.fx` then `.fx/live`, making each when `make`; `missing` only without `make`. */
async function checkFolders(root: string, make: boolean): Promise<"ok" | "missing" | Problem> {
  for (const folder of FOLDERS) {
    const path = join(root, folder);
    if (make) {
      await mkdir(path, { mode: 0o700 }).catch((error: unknown) => {
        if (codeOf(error) !== "EEXIST") throw error;
      });
    }
    let info;
    try {
      info = await lstat(path);
    } catch (error) {
      if (!make && codeOf(error) === "ENOENT") return "missing";
      throw error;
    }
    const kind = info.isSymbolicLink() ? "link" : info.isDirectory() ? "directory" : "other";
    const unsafe = liveFolderProblem(folder, { kind, uid: info.uid, mode: info.mode }, process.getuid?.() ?? 0);
    if (unsafe !== null) return unsafe;
  }
  return "ok";
}

export async function writeLiveRun(root: string, run: LiveRun): Promise<Problem[]> {
  const temporary = join(root, FOLDERS[1], `.${run.name}.tmp`);
  try {
    const folders = await checkFolders(root, true);
    if (typeof folders !== "string") return [folders];
    // `wx` refuses whatever is at the path, a link included
    const handle = await open(temporary, "wx", 0o600);
    try {
      await handle.chmod(0o600);
      await handle.writeFile(JSON.stringify(run));
    } finally {
      await handle.close();
    }
    await rename(temporary, fileOf(root, run.name));
    return [];
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => undefined);
    return [writeFailed(error)];
  }
}

/** Best effort: a file that stays is of a dead run for the next start. */
export async function removeLiveRun(root: string, name: string): Promise<void> {
  await rm(fileOf(root, name), { force: true }).catch(() => undefined);
}

type Read = { readonly run: LiveRun } | { readonly problem: Problem } | null;

/** One live file; null when it is gone. */
async function readLiveFile(root: string, name: string): Promise<Read> {
  const invalid = (reason: string): Read => ({ problem: problem("LIVE_RUN_INVALID", `${FOLDERS[1]}/${name}.json is not a live run: ${reason}`, 1) });
  try {
    const handle = await open(fileOf(root, name), READ_FLAGS);
    try {
      if (!(await handle.stat()).isFile()) return invalid("it is not a regular file");
      // one byte more than the limit, so that a larger file is refused without being read whole
      const buffer = Buffer.alloc(MAX_LIVE_BYTES + 1);
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
      const parsed = parseLiveRun(buffer.toString("utf8", 0, bytesRead), name);
      return parsed.ok ? { run: parsed.run } : invalid(parsed.reason);
    } finally {
      await handle.close();
    }
  } catch (error) {
    if (codeOf(error) === "ENOENT") return null;
    return invalid(codeOf(error) === "ELOOP" ? "it is a link" : "it cannot be read");
  }
}

function pidExists(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return codeOf(error) === "EPERM";
  }
}

/** Reads the process table once and answers for each pid. */
export async function processFacts(): Promise<(pid: number) => ProcessFact> {
  const table = await readProcesses();
  if (table === null) return (pid) => ({ exists: pidExists(pid), start: null });
  const starts = new Map(table.map((row) => [row.pid, row.start]));
  return (pid) => ({ exists: starts.has(pid), start: starts.get(pid) ?? null });
}

export async function readLiveRuns(root: string): Promise<{ runs: { run: LiveRun; state: LiveState }[]; problems: Problem[] }> {
  let names: string[];
  try {
    const folders = await checkFolders(root, false);
    if (folders === "missing") return { runs: [], problems: [] };
    if (folders !== "ok") return { runs: [], problems: [folders] };
    names = (await readdir(join(root, FOLDERS[1]))).filter((name) => name.endsWith(".json")).sort();
  } catch (error) {
    return { runs: [], problems: [problem("LIVE_FOLDER_UNSAFE", `${FOLDERS[1]} cannot be listed (${codeOf(error) ?? "unknown error"})`, 1)] };
  }
  const found: LiveRun[] = [];
  const problems: Problem[] = [];
  for (const name of names) {
    const read = await readLiveFile(root, name.slice(0, -".json".length));
    if (read === null) continue;
    if ("run" in read) found.push(read.run);
    else problems.push(read.problem);
  }
  // read after the files: a run written meanwhile must not be missing from the table
  const facts = await processFacts();
  return { runs: found.map((run) => ({ run, state: liveState(run, facts(run.pid)) })), problems };
}
