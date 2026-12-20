import { constants, type Stats } from "node:fs";
import { lstat, mkdtemp, open, readdir, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gitOk } from "../git/git.ts";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import { classifyEntries, sameFile, SPEC_WRITER_POLICY, type StagePolicy, type WalkEntry } from "../story/spec-stage.ts";

/** macOS 11 and later; `node:fs` does not export it, and it replaces `O_NOFOLLOW`. */
const O_NOFOLLOW_ANY = 0x20000000;
/** `O_NONBLOCK`: a FIFO swapped in after the walk must not hold the open; it has no effect on a regular file. */
const READ_FLAGS = constants.O_RDONLY | O_NOFOLLOW_ANY | constants.O_NONBLOCK;

export function platformRefusal(label: string): string {
  return `this platform cannot open a file without following a link in any component of its path (O_NOFOLLOW_ANY), so the ${label}'s files are not read`;
}

export const PLATFORM_REFUSAL = platformRefusal(SPEC_WRITER_POLICY.label);

export interface StagedFile {
  readonly path: string;
  readonly bytes: Buffer;
}

export interface Staged {
  readonly files: readonly StagedFile[];
  readonly problems: readonly Problem[];
}

export interface StageHooks {
  readonly beforeList?: (directory: string) => void;
  readonly afterWalk?: () => void;
  readonly afterRead?: () => void;
}

export interface StageInput {
  readonly worktree: string;
  readonly request: string;
  readonly hooks?: StageHooks;
  readonly followAny?: boolean;
  /** The agent's file names; the spec writer's when absent. */
  readonly policy?: StagePolicy;
}

async function probe(): Promise<boolean> {
  let folder: string | undefined;
  try {
    // The pid in the name: every guarded command probes too (REQ-033/S-6), in the same temp folder.
    folder = await realpath(await mkdtemp(join(tmpdir(), `fx-probe-${String(process.pid)}-`)));
    await writeFile(join(folder, "f"), "x");
    await symlink(folder, join(folder, "l"), "dir");
    const handle = await open(join(folder, "f"), READ_FLAGS);
    await handle.close();
    const through = await open(join(folder, "l", "f"), READ_FLAGS).then(
      async (opened) => {
        await opened.close();
        return "opened";
      },
      (error: unknown) => (error as NodeJS.ErrnoException).code,
    );
    return through === "ELOOP";
  } catch {
    return false;
  } finally {
    if (folder !== undefined) await rm(folder, { recursive: true, force: true });
  }
}

let probed: Promise<boolean> | undefined;

/** Whether this platform opens a file without following a link in any component of its path; asked once per process. */
export function noFollowAnySupported(): Promise<boolean> {
  probed ??= probe();
  return probed;
}

type Unsafe = (message: string) => Problem;

function unsafeOf(policy: StagePolicy): Unsafe {
  return (message) => problem(`${policy.code}_COPY_UNSAFE`, message, 1);
}

interface Folder {
  readonly path: string;
  readonly dev: number;
  readonly ino: number;
  /** The names listed; absent for the folders above the request folder. */
  names?: string[];
}

function entryOf(path: string, info: Stats): WalkEntry {
  const kind = info.isFile() ? "file" : info.isDirectory() ? "directory" : info.isSymbolicLink() ? "link" : "other";
  return { path, kind, nlink: info.nlink, dev: info.dev, ino: info.ino, size: info.size, mtimeMs: info.mtimeMs };
}

async function walk(worktree: string, relative: string, hooks: StageHooks, entries: WalkEntry[], folders: Folder[]): Promise<void> {
  const full = join(worktree, relative);
  const info = await lstat(full);
  const folder: Folder = { path: relative, dev: info.dev, ino: info.ino };
  folders.push(folder);
  hooks.beforeList?.(full);
  const names = (await readdir(full)).sort();
  folder.names = names;
  for (const name of names) {
    const path = `${relative}/${name}`;
    const entry = entryOf(path, await lstat(join(worktree, path)));
    entries.push(entry);
    if (entry.kind === "directory") await walk(worktree, path, hooks, entries, folders);
  }
}

async function trackedPaths(worktree: string, folder: string): Promise<string[]> {
  const output = await gitOk(["ls-tree", "-r", "--name-only", "-z", "HEAD", "--", folder], worktree).catch(() => "");
  return output.split("\0").filter((path) => path !== "");
}

async function rewalk(worktree: string, folders: readonly Folder[], unsafe: Unsafe): Promise<Problem[]> {
  const problems: Problem[] = [];
  for (const folder of folders) {
    const full = join(worktree, folder.path);
    const changed = await lstat(full).then(
      async (info) => {
        if (!info.isDirectory() || info.dev !== folder.dev || info.ino !== folder.ino) return true;
        if (folder.names === undefined) return false;
        const names = (await readdir(full)).sort();
        return names.length !== folder.names.length || names.some((name, index) => name !== folder.names?.[index]);
      },
      () => true,
    );
    if (changed) problems.push(unsafe(`${folder.path} changed while it was read`));
  }
  return problems;
}

async function readAccepted(worktree: string, accepted: readonly WalkEntry[], unsafe: Unsafe): Promise<{ files: StagedFile[]; problems: Problem[] }> {
  const files: StagedFile[] = [];
  const problems: Problem[] = [];
  for (const seen of accepted.filter((entry) => entry.kind === "file")) {
    try {
      const handle = await open(join(worktree, seen.path), READ_FLAGS);
      try {
        const opened = entryOf(seen.path, await handle.stat());
        if (sameFile(seen, opened)) files.push({ path: seen.path, bytes: await handle.readFile() });
        else problems.push(unsafe(`${seen.path} is not the file the walk saw`));
      } finally {
        await handle.close();
      }
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? "unknown";
      problems.push(unsafe(`${seen.path} could not be opened without following a link (${code})`));
    }
  }
  return { files, problems };
}

/**
 * Reads the request folder of the spec writer once, without trusting git status or a path checked earlier: the walk
 * lists every entry, each accepted file is opened through a descriptor that refuses a link anywhere in its path, and
 * the folders are checked again after the last read. The bytes stay in memory.
 */
export async function stageRequestFolder(input: StageInput): Promise<Staged> {
  const hooks = input.hooks ?? {};
  const policy = input.policy ?? SPEC_WRITER_POLICY;
  const unsafe = unsafeOf(policy);
  const supported = input.followAny === false ? false : await noFollowAnySupported();
  if (!supported) return { files: [], problems: [unsafe(platformRefusal(policy.label))] };
  try {
    const worktree = await realpath(input.worktree);
    const request = `.factory/requests/${input.request}`;
    const folders: Folder[] = [];
    const chain = ["", ".factory", ".factory/requests", request];
    for (const relative of chain) {
      const info = await lstat(join(worktree, relative));
      if (!info.isDirectory()) return { files: [], problems: [unsafe(`${relative === "" ? worktree : relative} is not a real folder (link or other)`)] };
      if (relative !== request) folders.push({ path: relative, dev: info.dev, ino: info.ino });
    }
    const entries: WalkEntry[] = [];
    const walked: Folder[] = [];
    await walk(worktree, request, hooks, entries, walked);
    folders.push(...walked);
    const classified = classifyEntries({ request: input.request, entries, tracked: await trackedPaths(worktree, request), policy });
    if (classified.problems.length > 0) return { files: [], problems: classified.problems };
    hooks.afterWalk?.();
    const read = await readAccepted(worktree, classified.accepted, unsafe);
    hooks.afterRead?.();
    const problems = [...read.problems, ...(await rewalk(worktree, folders, unsafe))];
    return problems.length > 0 ? { files: [], problems } : { files: read.files, problems: [] };
  } catch (error) {
    return { files: [], problems: [unsafe(`the request folder could not be read (${(error as NodeJS.ErrnoException).code ?? "unknown"})`)] };
  }
}
