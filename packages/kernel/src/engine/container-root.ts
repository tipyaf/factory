import { chmod, copyFile, lstat, mkdir, readdir, readlink, rm, stat, symlink, writeFile } from "node:fs/promises";
import { join, posix } from "node:path";
import { fileURLToPath } from "node:url";
import type { EntryCall } from "./container-entry.ts";

const ENTRY = fileURLToPath(new URL("container-entry.ts", import.meta.url));
/** A folder of the machine that may be a link into `/usr`. */
const SYSTEM_LINKS = ["/bin", "/sbin", "/lib", "/lib64"] as const;
const ENTRY_BYTES = 4096;

export function runFolderPath(parent: string, name: string): string {
  return join(parent, `fx-agent-${name}`);
}

export async function removeRunFolder(parent: string, name: string): Promise<void> {
  await rm(runFolderPath(parent, name), { recursive: true, force: true });
}

export interface RunFolderInput {
  readonly folder: string;
  /** Every mount of the container, as its source and its target; a tmpfs has no source. */
  readonly mounts: readonly (readonly [string | null, string])[];
  readonly login: string;
  readonly call: EntryCall;
  readonly user: { readonly uid: number; readonly gid: number; readonly home: string };
}

async function writePrivate(path: string, text: string): Promise<void> {
  await writeFile(path, text, { mode: 0o600, flag: "wx" });
  await chmod(path, 0o600);
}

async function makeRoot({ folder, mounts, user }: RunFolderInput): Promise<void> {
  const root = join(folder, "root");
  const files: string[] = [];
  for (const path of ["proc", "dev", "sys", "etc", "run/factory/egress"]) await mkdir(join(root, path), { recursive: true });
  for (const [source, target] of mounts) {
    // a source not written yet, or absent here, is a file
    const isFolder = source === null || (await stat(source).then((info) => info.isDirectory(), () => false));
    if (isFolder) await mkdir(join(root, target), { recursive: true });
    else files.push(join(root, target));
  }
  for (const file of files) {
    await mkdir(posix.dirname(file), { recursive: true });
    await writeFile(file, "", { flag: "a" });
  }
  for (const link of SYSTEM_LINKS) {
    const target = await readlink(link).catch(() => null);
    if (target !== null) await symlink(target, join(root, link));
  }
  const { uid, gid, home } = user;
  await writeFile(join(root, "etc", "passwd"), `user:x:${String(uid)}:${String(gid)}::${home}:/bin/sh\n`);
  await writeFile(join(root, "etc", "group"), `user:x:${String(gid)}:\n`);
}

/** Fills the run folder; the folder itself is made by the caller, with an exclusive create. */
export async function fillRunFolder(input: RunFolderInput): Promise<void> {
  const { folder } = input;
  await mkdir(join(folder, "egress"), { mode: 0o700 });
  await writePrivate(join(folder, "containers.conf"), "");
  await writePrivate(join(folder, "login.json"), input.login);
  await writePrivate(join(folder, "call.json"), JSON.stringify(input.call));
  await copyFile(ENTRY, join(folder, "entry.ts"));
  await makeRoot(input);
}

/** Makes the run folder, closed to others; refuses one that is already there. */
export async function makeRunFolder(folder: string): Promise<void> {
  await mkdir(folder, { mode: 0o700 });
  await chmod(folder, 0o700);
}

/** Names are read as bytes: a name that is not UTF-8 must not count as gone. */
async function sizeOf(path: Buffer): Promise<number> {
  try {
    const info = await lstat(path);
    let size = Math.max(ENTRY_BYTES, info.blocks * 512);
    if (info.isDirectory()) {
      for (const name of await readdir(path, { encoding: "buffer" })) size += await sizeOf(Buffer.concat([path, Buffer.from("/"), name]));
    }
    return size;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT" ? 0 : Infinity;
  }
}

/** The bytes on disk of every entry, following no link; `Infinity` when one cannot be read. */
export function folderSize(folder: string): Promise<number> {
  return sizeOf(Buffer.from(folder));
}
