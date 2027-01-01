import { randomBytes } from "node:crypto";
import { constants, type Dirent, type Stats } from "node:fs";
import { lstat, mkdir, open, readdir, readlink, realpath, rename, rmdir, symlink, unlink, type FileHandle } from "node:fs/promises";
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

/**
 * Runs `use` for each of `paths`, in order, on the open folder that holds it and on its last name; `undefined` when `way`
 * is `look` and there is no such folder. The folders two paths in a row share are opened once: a list in order is read
 * at about the cost of plain reads.
 */
async function eachWithin<T>(base: string, paths: readonly string[], way: Way, use: (folder: Held, name: string) => Promise<T>): Promise<(T | undefined)[]> {
  const found: (T | undefined)[] = [];
  const held: { readonly part: string; readonly folder: Held | undefined }[] = [];
  const top = await holdBase(base);
  if (top === undefined && way !== "look") throw unsafe(base, "does not exist");
  const current = (): Held | undefined => (held.length === 0 ? top : held[held.length - 1]?.folder);
  const leave = async (kept: number): Promise<void> => {
    for (const { folder } of held.splice(kept)) await folder?.handle.close();
  };
  let at = "";
  try {
    for (const path of paths) {
      at = path;
      const parts = partsOf(path);
      const name = parts.pop() ?? "";
      const differs = parts.findIndex((part, index) => held[index]?.part !== part);
      await leave(differs === -1 ? parts.length : differs);
      for (const part of parts.slice(held.length)) {
        const from = current();
        held.push({ part, folder: from === undefined ? undefined : await enter(from, part, way) });
      }
      const folder = current();
      found.push(folder === undefined ? undefined : await use(folder, name));
    }
    return found;
  } catch (error) {
    throw codeOf(error) === "unknown" ? error : unsafe(join(base, at), `cannot be reached without following a link, or changed meanwhile (${codeOf(error)})`);
  } finally {
    await leave(0);
    await top?.handle.close();
  }
}

/** `eachWithin` for one path. */
async function within<T>(base: string, path: string, way: Way, use: (folder: Held, name: string) => Promise<T>): Promise<T | undefined> {
  return (await eachWithin(base, [path], way, use))[0];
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

function standsAt(folder: Held, name: string): Promise<boolean> {
  return lstat(`${folder.self}/${name}`).then(() => true, (error: unknown) => {
    if (codeOf(error) === "ENOENT") return false;
    throw error;
  });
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

/** An entry found by `listInside`; `closed` is a folder that was to be entered and cannot be opened. */
export interface Listed {
  readonly path: string;
  readonly kind: "folder" | "closed" | "file" | "link" | "other";
}

function kindOf(entry: Dirent): Listed["kind"] {
  if (entry.isSymbolicLink()) return "link";
  if (entry.isDirectory()) return "folder";
  return entry.isFile() ? "file" : "other";
}

async function listAt(folder: Held, prefix: string, enters: (path: string) => boolean, found: Listed[]): Promise<void> {
  for (const entry of await readdir(folder.self, { withFileTypes: true })) {
    const path = `${prefix}${entry.name}`;
    const kind = kindOf(entry);
    if (kind !== "folder" || !enters(path)) {
      found.push({ path, kind });
      continue;
    }
    const before = found.length;
    let inner: Held | undefined;
    try {
      inner = await hold(`${folder.self}/${entry.name}`);
      await listAt(inner, `${path}/`, enters, found);
      found.push({ path, kind });
    } catch {
      found.length = before;
      found.push({ path, kind: "closed" });
    } finally {
      await inner?.handle.close();
    }
  }
}

/** Every entry under `base`, never following a link; `enters` says which folders are listed too. */
export async function listInside(base: string, enters: (path: string) => boolean): Promise<Listed[]> {
  const top = await holdBase(base);
  if (top === undefined) throw unsafe(base, "does not exist");
  const found: Listed[] = [];
  try {
    await listAt(top, "", enters, found);
  } finally {
    await top.handle.close();
  }
  return found;
}

/**
 * Puts what `make` creates under a new name of `folder` in place of `name`, which is never removed first; a folder there
 * goes once the new entry is made. `check` may refuse what stands there once the new entry is made. A failure leaves no new entry.
 */
async function replaceAt(folder: Held, name: string, make: (made: string) => Promise<void>, check?: (standing: Stats | undefined) => void): Promise<void> {
  const madeName = `.fx-new-${randomBytes(8).toString("hex")}`;
  const made = `${folder.self}/${madeName}`;
  const path = `${folder.self}/${name}`;
  try {
    await make(madeName);
    const standing = await lstat(path).catch((error: unknown) => {
      if (codeOf(error) === "ENOENT") return undefined;
      throw error;
    });
    check?.(standing);
    if (standing?.isDirectory() === true) await removeAt(folder, name);
    await rename(made, path);
  } catch (error) {
    await removeAt(folder, madeName);
    throw error;
  }
}

/** What stands at each of `paths` in `base`, never following a link. */
export async function entriesInside(base: string, paths: readonly string[]): Promise<Entry[]> {
  return (await eachWithin(base, paths, "look", readAt)).map((entry) => entry ?? { kind: "absent" });
}

/** The bytes of the target of each link among `paths` in `base`, which need not be text; `undefined` for anything else. */
export async function linkTargetsInside(base: string, paths: readonly string[]): Promise<(Buffer | undefined)[]> {
  return eachWithin(base, paths, "look", (folder, name) => readlink(`${folder.self}/${name}`, { encoding: "buffer" }).catch(() => undefined));
}

/** What stands at `path` in `base`, never following a link. */
export async function entryInside(base: string, path: string): Promise<Entry> {
  return (await within(base, path, "look", readAt)) ?? { kind: "absent" };
}

const textOf = (entry: Entry | undefined): string | undefined => (entry?.kind === "file" ? entry.bytes.toString("utf8") : undefined);

/** The text of the regular file `path` in `base`; `undefined` for anything else, a file behind a link included. */
export async function readTextInside(base: string, path: string): Promise<string | undefined> {
  return textOf(await entryInside(base, path));
}

/** The text of each of `paths` in `base`, by path; empty for anything but a regular file, a file behind a link included. */
export async function readTextsInside(base: string, paths: readonly string[]): Promise<Map<string, string>> {
  const entries = await entriesInside(base, paths);
  return new Map(paths.map((path, index) => [path, textOf(entries[index]) ?? ""]));
}

/** Removes what stands at `path` in `base`, a folder with all it holds; a link goes, never its target. */
export async function removeInside(base: string, path: string): Promise<void> {
  await within(base, path, "look", removeAt);
}

/** Writes a new file at `path` in `base` and the folders on its way, in place of a regular file alone: a link there or on the way refuses the write. */
export async function writeInside(base: string, path: string, content: string | Uint8Array): Promise<void> {
  await within(base, path, "make", async (folder, name) => {
    const refused = (): Error => unsafe(join(base, path), "is not a regular file");
    const { kind } = await readAt(folder, name);
    if (kind !== "file" && kind !== "absent") throw refused();
    // Looked at again: another process may have made an entry there while the content was written.
    await replaceAt(folder, name, (made) => createAt(folder, made, content), (standing) => {
      if (standing !== undefined && !standing.isFile()) throw refused();
    });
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
    await replaceAt(folder, name, (made) => (entry.kind === "link" ? symlink(entry.target, `${folder.self}/${made}`) : createAt(folder, made, entry.bytes, entry.mode)));
  });
}

/** Moves what stands at `path` in `base` to `toPath` in `toBase`, where nothing may stand, without reading it; both are on one volume. False when nothing stands there. */
export async function moveInside(base: string, path: string, toBase: string, toPath: string): Promise<boolean> {
  const moved = await within(base, path, "look", async (folder, name) => {
    if (!(await standsAt(folder, name))) return false;
    await within(toBase, toPath, "make", async (toFolder, toName) => {
      if (await standsAt(toFolder, toName)) throw unsafe(join(toBase, toPath), "exists already");
      await rename(`${folder.self}/${name}`, `${toFolder.self}/${toName}`);
    });
    return true;
  });
  return moved ?? false;
}

/** Changes the mode of the regular files among `paths` in `base`; nothing else is touched. */
export async function chmodInside(base: string, paths: readonly string[], change: (mode: number) => number): Promise<void> {
  await eachWithin(base, paths, "look", async (folder, name) => {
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
