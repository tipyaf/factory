import { closeSync, constants, fstatSync, openSync, readFileSync, renameSync, unlinkSync, writeSync } from "node:fs";
import { lstat, mkdir, readdir, unlink } from "node:fs/promises";
import { join } from "node:path";
import { processFacts } from "../engine/live-files.ts";
import type { ProcessFact } from "../story/live-run.ts";
import { fileVerdict, folderVerdict, holderLives, type FileEntry, type FolderEntry } from "../story/schedule-lease.ts";
import { parseCommandEntry, type CommandEntry } from "../story/schedule-lines.ts";
import { childrenText, parseChildren, type ChildEntry, type OutputFds, type ResultProblem } from "../story/schedule-stop.ts";
import { O_NOFOLLOW_ANY, SCHEDULE_LOCK_UNSAFE } from "./schedule-lock.ts";

const FX = ".fx";
const SCHEDULER = ".fx/scheduler";
const CHILDREN_FILE = ".fx/scheduler/children.json";
const COMMANDS_FOLDER = ".fx/scheduler/commands";
const OUTPUT_FOLDER = ".fx/scheduler/output";
const READ_FLAGS = constants.O_RDONLY | O_NOFOLLOW_ANY | constants.O_NONBLOCK;
const CREATE_FLAGS = constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | O_NOFOLLOW_ANY;
const OUTPUT_FLAGS = constants.O_RDWR | constants.O_CREAT | constants.O_EXCL | O_NOFOLLOW_ANY;

interface Info {
  readonly isFile: () => boolean;
  readonly isDirectory: () => boolean;
  readonly isSymbolicLink: () => boolean;
  readonly uid: number;
  readonly mode: number;
  readonly nlink: number;
  readonly dev: number;
  readonly ino: number;
}

function entryOf(info: Info): FolderEntry & FileEntry {
  const kind = info.isFile() ? "file" : info.isDirectory() ? "directory" : info.isSymbolicLink() ? "link" : "other";
  return { kind, uid: info.uid, mode: info.mode & 0o7777, nlink: info.nlink, dev: info.dev, ino: info.ino };
}

function codeOf(error: unknown): string | undefined {
  return (error as NodeJS.ErrnoException).code;
}

function unsafe(path: string, message: string): ResultProblem {
  return { code: SCHEDULE_LOCK_UNSAFE, message, path };
}

/** Judges a folder under the repository: `undefined` when it is absent, a problem when it is not a private folder of ours. */
async function judgeFolder(root: string, rel: string, uid: number): Promise<{ readonly missing: boolean; readonly problem?: ResultProblem }> {
  try {
    const verdict = folderVerdict(entryOf(await lstat(join(root, rel))), uid);
    return verdict === "ok" ? { missing: false } : { missing: false, problem: unsafe(rel, `${rel} is not a safe folder (${verdict})`) };
  } catch (error) {
    if (codeOf(error) === "ENOENT" || codeOf(error) === "ENOTDIR") return { missing: true };
    return { missing: false, problem: unsafe(rel, `${rel} cannot be read: ${error instanceof Error ? error.message : String(error)}`) };
  }
}

/** Reads a file of the scheduler's folder: opened without following a link, judged on its descriptor. `undefined` when absent. */
export function readSafe(root: string, rel: string, uid: number): { readonly text: string } | { readonly problem: ResultProblem } | undefined {
  let fd: number;
  try {
    fd = openSync(join(root, rel), READ_FLAGS);
  } catch (error) {
    if (codeOf(error) === "ENOENT") return undefined;
    return { problem: unsafe(rel, `${rel} cannot be opened: ${error instanceof Error ? error.message : String(error)}`) };
  }
  try {
    const verdict = fileVerdict(entryOf(fstatSync(fd)), uid);
    if (verdict !== "ok") return { problem: unsafe(rel, `${rel} is not a safe file (${verdict})`) };
    return { text: readFileSync(fd, "utf8") };
  } finally {
    closeSync(fd);
  }
}

export type ChildrenRead = { readonly token: string; readonly children: ChildEntry[] } | { readonly problem: ResultProblem };

const NO_CHILDREN = { token: "", children: [] };

/** The children an earlier scheduler recorded; none when there is no file. */
export async function readChildren(root: string, uid: number): Promise<ChildrenRead> {
  for (const rel of [FX, SCHEDULER]) {
    const folder = await judgeFolder(root, rel, uid);
    if (folder.problem !== undefined) return { problem: folder.problem };
    if (folder.missing) return NO_CHILDREN;
  }
  return readChildrenFile(root, uid);
}

/** `children.json` alone, for a caller that judges the folders itself. */
export function readChildrenFile(root: string, uid: number): ChildrenRead {
  const read = readSafe(root, CHILDREN_FILE, uid);
  if (read === undefined) return NO_CHILDREN;
  if ("problem" in read) return read;
  const parsed = parseChildren(read.text);
  if (parsed === undefined) return { problem: unsafe(CHILDREN_FILE, `${CHILDREN_FILE} is not a list of children`) };
  return parsed;
}

/** Writes `children.json` synchronously (a new private file, then a rename), so that a child is listed before the loop awaits anything. */
export function writeChildren(root: string, token: string, children: readonly ChildEntry[]): void {
  const path = join(root, CHILDREN_FILE);
  const temporary = `${path}.${String(process.pid)}.tmp`;
  const fd = openSync(temporary, CREATE_FLAGS, 0o600);
  try {
    writeSync(fd, childrenText(token, children));
  } finally {
    closeSync(fd);
  }
  renameSync(temporary, path);
}

export interface ChildOutput {
  readonly paths: { readonly stdout: string; readonly stderr: string };
  readonly fds: OutputFds;
}

/** Creates the two private files a child writes to, in a folder judged first. */
export async function createOutput(root: string, uid: number, number: number): Promise<ChildOutput | { readonly problem: ResultProblem }> {
  try {
    await mkdir(join(root, OUTPUT_FOLDER), { mode: 0o700 }).catch((error: unknown) => {
      if (codeOf(error) !== "EEXIST") throw error;
    });
    const folder = await judgeFolder(root, OUTPUT_FOLDER, uid);
    if (folder.problem !== undefined) return { problem: folder.problem };
    const name = `${OUTPUT_FOLDER}/${String(process.pid)}-${String(number)}`;
    const paths = { stdout: `${name}.out`, stderr: `${name}.err` };
    const stdout = openSync(join(root, paths.stdout), OUTPUT_FLAGS, 0o600);
    return { paths, fds: { stdout, stderr: openSync(join(root, paths.stderr), OUTPUT_FLAGS, 0o600) } };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { problem: unsafe(OUTPUT_FOLDER, `the output files cannot be created: ${message}`) };
  }
}

export async function removeOutput(root: string, output: ChildOutput): Promise<void> {
  closeSync(output.fds.stdout);
  closeSync(output.fds.stderr);
  for (const path of [output.paths.stdout, output.paths.stderr]) await unlink(join(root, path)).catch(() => undefined);
}

/** Removes every file of the output folder: to be called when no child of an earlier scheduler runs. */
export async function sweepOutput(root: string, uid: number): Promise<ResultProblem | undefined> {
  const folder = await judgeFolder(root, OUTPUT_FOLDER, uid);
  if (folder.problem !== undefined || folder.missing) return folder.problem;
  for (const name of await readdir(join(root, OUTPUT_FOLDER))) await unlink(join(root, OUTPUT_FOLDER, name)).catch(() => undefined);
  return undefined;
}

export interface PersonCommand {
  readonly pid: number;
  readonly command: string;
}

export interface CommandsRead {
  readonly persons: PersonCommand[];
  readonly problems: ResultProblem[];
}

/** The holders that live; the process table is read once, and only when one with a start time answers. */
export async function livingHolders<T extends { readonly pid: number; readonly start?: string }>(
  holders: readonly T[],
  isAlive: (pid: number) => boolean,
  readFacts: () => Promise<(pid: number) => ProcessFact> = processFacts,
  pidAnswers: (pid: number) => boolean = isAlive,
): Promise<T[]> {
  const found = holders.map((holder) => {
    const known = isAlive(holder.pid);
    return { holder, known, answers: known || pidAnswers(holder.pid) };
  });
  const facts = found.some((item) => item.answers && item.holder.start !== undefined) ? await readFacts() : undefined;
  return found.filter(({ holder, known, answers }) => holderLives(holder.start, facts?.(holder.pid), known, answers)).map((item) => item.holder);
}

/** A new process with the same pid may have written its own file since `text` was read; synchronous, to leave it no time. */
function removeUnchanged(root: string, rel: string, uid: number, text: string): void {
  const again = readSafe(root, rel, uid);
  if (again === undefined || !("text" in again) || again.text !== text) return;
  try {
    unlinkSync(join(root, rel));
  } catch {
    // already gone
  }
}

/** A registration file the command has created and not yet filled: its pid is the name's, and it is a person's command. */
function startingEntry(name: string): CommandEntry | undefined {
  const pid = Number(name.slice(0, -".json".length));
  return Number.isSafeInteger(pid) && pid > 0 ? { pid, startedAt: "", command: "", scheduled: false } : undefined;
}

/** The live commands of a person in `.fx/scheduler/commands`; the files of the dead are removed, a child's too. */
export async function listCommands(
  root: string,
  uid: number,
  isAlive: (pid: number) => boolean,
  readFacts: () => Promise<(pid: number) => ProcessFact> = processFacts,
): Promise<CommandsRead> {
  for (const rel of [FX, SCHEDULER, COMMANDS_FOLDER]) {
    const folder = await judgeFolder(root, rel, uid);
    if (folder.problem !== undefined) return { persons: [], problems: [folder.problem] };
    if (folder.missing) return { persons: [], problems: [] };
  }
  const found: { readonly rel: string; readonly text: string; readonly entry: CommandEntry }[] = [];
  const problems: ResultProblem[] = [];
  for (const name of (await readdir(join(root, COMMANDS_FOLDER))).filter((item) => item.endsWith(".json")).sort()) {
    const rel = `${COMMANDS_FOLDER}/${name}`;
    const info = await lstat(join(root, rel)).catch(() => undefined);
    if (info === undefined) continue;
    if (!info.isFile()) {
      problems.push(unsafe(rel, `${rel} is not a regular file`));
      continue;
    }
    const read = readSafe(root, rel, uid);
    if (read === undefined) continue;
    if ("problem" in read) {
      problems.push(read.problem);
      continue;
    }
    const entry: CommandEntry | undefined = read.text === "" ? startingEntry(name) : parseCommandEntry(read.text);
    if (entry === undefined) {
      problems.push(unsafe(rel, `${rel} is not a command entry`));
    } else {
      found.push({ rel, text: read.text, entry });
    }
  }
  const living = await livingHolders(
    found.map((item) => item.entry),
    isAlive,
    readFacts,
  );
  const persons: PersonCommand[] = [];
  for (const { rel, text, entry } of found) {
    if (!living.includes(entry)) removeUnchanged(root, rel, uid, text);
    else if (!entry.scheduled) persons.push({ pid: entry.pid, command: entry.command });
  }
  return { persons, problems };
}
