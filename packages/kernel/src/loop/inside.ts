import { constants } from "node:fs";
import { lstat, mkdir, open, readdir, readlink, realpath, rmdir, symlink, unlink, type FileHandle } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { worktreeFolderProblem } from "../git/git.ts";

/**
 * File access of the kernel in a folder an agent or a sandboxed command wrote in. The kernel runs outside every sandbox,
 * so it must never follow a link found there: each folder on the way is opened without following a link and stays
 * open, and the entry is then named from that open folder (`/.vol` on macOS, `/proc/self/fd` on Linux), never by its
 * full path. A process that changes the tree meanwhile cannot lead the kernel elsewhere.
 */

/** What stands at a path: `absent` also when a folder on the way is missing, a link or a file, as git sees it. */
export type Entry =
  | { readonly kind: "absent" }
  | { readonly kind: "folder" }
  | { readonly kind: "other" }
  | { readonly kind: "file"; readonly bytes: Buffer; readonly mode: number }
  | { readonly kind: "link"; readonly target: string };

const FOLDER_FLAGS = constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW;
/** `O_NONBLOCK`: a FIFO must not hold the open; it has no effect on a regular file. */
const READ_FLAGS = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;
const CREATE_FLAGS = constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW;

const codeOf = (error: unknown): string => (error as NodeJS.ErrnoException).code ?? "unknown";

function unsafe(path: string, why: string): Error {
  return new Error(`WORKTREE_PATH_UNSAFE: ${path} ${why}`);
}

/** An open folder; `self` names it whatever happens to its path. */
interface Held {
  readonly handle: FileHandle;
  readonly self: string;
}

async function hold(path: string): Promise<Held> {
  const handle = await open(path, FOLDER_FLAGS);
  try {
    if (process.platform === "linux") return { handle, self: `/proc/self/fd/${String(handle.fd)}` };
    const info = await handle.stat({ bigint: true });
    const self = `/.vol/${String(info.dev)}/${String(info.ino)}`;
    // A volume without this naming would show every entry as absent.
    const named = await lstat(self, { bigint: true }).catch(() => undefined);
    if (named?.ino !== info.ino || named.dev !== info.dev) throw unsafe(path, "is on a volume whose folders cannot be named by their number");
    return { handle, self };
  } catch (error) {
    await handle.close();
    throw error;
  }
}

function partsOf(path: string): string[] {
  const parts = path.split("/");
  if (parts.some((part) => part === "" || part === "." || part === "..")) throw unsafe(path === "" ? "an empty path" : path, "is not a plain relative path");
  return parts;
}

/** The folder `base`, which must be a real folder; the folders above it are the user's own and may be links. `undefined` when it does not exist. */
async function holdBase(base: string): Promise<Held | undefined> {
  const moved = await worktreeFolderProblem(base);
  if (moved !== undefined) throw new Error(`${moved.code}: ${moved.message}`);
  const given = resolve(base);
  try {
    return await hold(join(await realpath(dirname(given)), basename(given)));
  } catch (error) {
    if (codeOf(error) === "ENOENT") return undefined;
    throw codeOf(error) === "unknown" ? error : unsafe(base, `is not a real folder (${codeOf(error)})`);
  }
}

/** What to do with a folder missing on the way: stop there, make it, or make it in place of a link or a file. */
type Way = "look" | "make" | "clear";

async function enter(folder: Held, part: string, way: Way): Promise<Held | undefined> {
  const path = `${folder.self}/${part}`;
  try {
    return await hold(path);
  } catch (error) {
    const missing = codeOf(error) === "ENOENT";
    // A link opened as a folder gives one or the other, by platform; a file gives ENOTDIR.
    const blocked = codeOf(error) === "ENOTDIR" || codeOf(error) === "ELOOP";
    if (way === "look" && (missing || blocked)) return undefined;
    if (!missing && !(blocked && way === "clear")) throw error;
    if (blocked) await unlink(path);
  }
  await mkdir(path);
  return hold(path);
}

/** Runs `use` on the open folder that holds `path` and on its last name; `undefined` when `way` is `look` and there is no such folder. */
async function within<T>(base: string, path: string, way: Way, use: (folder: Held, name: string) => Promise<T>): Promise<T | undefined> {
  const parts = partsOf(path);
  const name = parts.pop() ?? "";
  let folder = await holdBase(base);
  if (folder === undefined && way !== "look") throw unsafe(base, "does not exist");
  try {
    for (const part of parts) {
      if (folder === undefined) return undefined;
      const next = await enter(folder, part, way);
      await folder.handle.close();
      folder = next;
    }
    return folder === undefined ? undefined : await use(folder, name);
  } catch (error) {
    throw codeOf(error) === "unknown" ? error : unsafe(join(base, path), `cannot be reached without following a link, or changed meanwhile (${codeOf(error)})`);
  } finally {
    await folder?.handle.close().catch(() => undefined);
  }
}

async function readAt(folder: Held, name: string): Promise<Entry> {
  const path = `${folder.self}/${name}`;
  let handle: FileHandle;
  try {
    handle = await open(path, READ_FLAGS);
  } catch (error) {
    if (codeOf(error) === "ENOENT") return { kind: "absent" };
    if (codeOf(error) !== "ELOOP") return { kind: "other" };
    return readlink(path).then((target) => ({ kind: "link", target }), () => ({ kind: "other" }));
  }
  try {
    const info = await handle.stat();
    if (info.isDirectory()) return { kind: "folder" };
    return info.isFile() ? { kind: "file", bytes: await handle.readFile(), mode: info.mode & 0o777 } : { kind: "other" };
  } finally {
    await handle.close();
  }
}

async function removeAt(folder: Held, name: string): Promise<void> {
  const path = `${folder.self}/${name}`;
  const info = await lstat(path).catch((error: unknown) => {
    if (codeOf(error) === "ENOENT") return undefined;
    throw error;
  });
  if (info === undefined) return;
  if (!info.isDirectory()) {
    await unlink(path);
    return;
  }
  const inner = await hold(path);
  try {
    for (const entry of await readdir(inner.self)) await removeAt(inner, entry);
  } finally {
    await inner.handle.close();
  }
  await rmdir(path);
}

async function createAt(folder: Held, name: string, content: string | Uint8Array, mode?: number): Promise<void> {
  const handle = await open(`${folder.self}/${name}`, CREATE_FLAGS, mode ?? 0o666);
  try {
    await handle.writeFile(content);
    if (mode !== undefined) await handle.chmod(mode);
  } finally {
    await handle.close();
  }
}

/** What stands at `path` in `base`, never following a link. */
export async function entryInside(base: string, path: string): Promise<Entry> {
  return (await within(base, path, "look", readAt)) ?? { kind: "absent" };
}

/** The text of the regular file `path` in `base`; `undefined` for anything else, a file behind a link included. */
export async function readTextInside(base: string, path: string): Promise<string | undefined> {
  const entry = await entryInside(base, path);
  return entry.kind === "file" ? entry.bytes.toString("utf8") : undefined;
}

/** Removes what stands at `path` in `base`, a folder with all it holds; a link goes, never its target. */
export async function removeInside(base: string, path: string): Promise<void> {
  await within(base, path, "look", removeAt);
}

/** Writes a new file at `path` in `base` and the folders on its way, in place of a regular file alone: a link there or on the way refuses the write. */
export async function writeInside(base: string, path: string, content: string | Uint8Array): Promise<void> {
  await within(base, path, "make", async (folder, name) => {
    const { kind } = await readAt(folder, name);
    if (kind === "file") await unlink(`${folder.self}/${name}`);
    else if (kind !== "absent") throw unsafe(join(base, path), "is not a regular file");
    await createAt(folder, name, content);
  });
}

/** Makes the link `path` in `base`, which must not exist; its folder must be a real folder of `base`. */
export async function linkInside(base: string, path: string, target: string): Promise<void> {
  await within(base, path, "make", (folder, name) => symlink(target, `${folder.self}/${name}`));
}

/** Puts `entry` back at `path` in `base`, in place of whatever stands there or on the way: a link is removed, never followed. */
export async function restoreInside(base: string, path: string, entry: Entry): Promise<void> {
  if (entry.kind === "absent" || entry.kind === "folder") {
    await removeInside(base, path);
    return;
  }
  if (entry.kind === "other") throw unsafe(join(base, path), "was no file and no link, and cannot be put back");
  await within(base, path, "clear", async (folder, name) => {
    await removeAt(folder, name);
    if (entry.kind === "link") await symlink(entry.target, `${folder.self}/${name}`);
    else await createAt(folder, name, entry.bytes, entry.mode);
  });
}

/** Changes the mode of the regular file `path` in `base`; nothing else is touched. */
export async function chmodInside(base: string, path: string, change: (mode: number) => number): Promise<void> {
  await within(base, path, "look", async (folder, name) => {
    const handle = await open(`${folder.self}/${name}`, READ_FLAGS).catch(() => undefined);
    if (handle === undefined) return;
    try {
      const info = await handle.stat();
      if (info.isFile()) await handle.chmod(change(info.mode & 0o777));
    } finally {
      await handle.close();
    }
  });
}

/** The folder of the files an agent hands to the kernel. Git ignores it, so nothing else clears it between two runs. */
const HANDOFF_FOLDER = ".fx";

/** Removes the handoff file or folder `path` (under `.fx`) of `worktree`; a link or a file that stands for `.fx` itself goes too. */
export async function clearHandoff(worktree: string, path: string): Promise<void> {
  const { kind } = await entryInside(worktree, HANDOFF_FOLDER);
  if (kind !== "folder" && kind !== "absent") await removeInside(worktree, HANDOFF_FOLDER);
  await removeInside(worktree, path);
}

/** Reads the handoff file `path` (under `.fx`) of `worktree`, then removes it; `undefined` when it is no regular file or lies behind a link. */
export async function takeHandoff(worktree: string, path: string): Promise<string | undefined> {
  const text = await readTextInside(worktree, path);
  await clearHandoff(worktree, path);
  return text;
}
