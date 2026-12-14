import { existsSync } from "node:fs";
import { mkdtemp, readdir, realpath, rm, stat } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { delimiter, dirname, isAbsolute, join, resolve } from "node:path";

/** Where the run's temporary folder is made: outside the home folder and outside `/private/var/folders`. */
const TEMP_PARENT = "/private/tmp/";

/** The `/usr/bin/sandbox-exec` check of `sandboxProblems`. */
export function hasSandboxExec(): boolean {
  return existsSync("/usr/bin/sandbox-exec");
}

async function isFile(path: string): Promise<boolean> {
  return stat(path).then((info) => info.isFile(), () => false);
}

/** The folder of the first `pnpm` of the `PATH`'s absolute entries, and the folder two levels above its real path. */
async function pnpmPaths(pathVariable: string): Promise<string[]> {
  for (const folder of pathVariable.split(delimiter)) {
    if (!isAbsolute(folder) || !(await isFile(join(folder, "pnpm")))) continue;
    const real = await realpath(join(folder, "pnpm"));
    return [folder, dirname(dirname(real))];
  }
  return [];
}

/**
 * The paths a sandboxed agent run on the main checkout `root` may read besides its worktree: the dependency folders
 * the worktree links to, the Node.js installation and `pnpm`.
 */
export async function readablePaths(root: string, pathVariable: string): Promise<string[]> {
  const realRoot = await realpath(root);
  const packages = await readdir(join(realRoot, "packages"), { withFileTypes: true }).catch(() => []);
  const modules = [join(realRoot, "node_modules"), ...packages.filter((entry) => entry.isDirectory()).map((entry) => join(realRoot, "packages", entry.name, "node_modules"))];
  const node = dirname(dirname(await realpath(process.execPath)));
  return [...modules, node, ...(await pnpmPaths(pathVariable))];
}

/** The real path of each path that exists, besides the path as given. */
export async function withRealPaths(paths: readonly string[]): Promise<string[]> {
  const all: string[] = [];
  for (const path of paths) {
    all.push(path);
    const real = await realpath(path).catch(() => null);
    if (real !== null && real !== path) all.push(real);
  }
  return all;
}

/**
 * Whether a run folder may be made under `fallback`: absolute, and outside the home folder and `/private/var/folders`
 * once normalised (`//`, `..`) and, when it exists, once its links are resolved.
 */
async function usableFallback(fallback: string): Promise<boolean> {
  if (!isAbsolute(fallback)) return false;
  const real = await realpath(fallback).catch(() => null);
  const candidates = real === null ? [resolve(fallback)] : [resolve(fallback), real];
  const home = await realpath(homedir()).catch(() => homedir());
  const hidden = [homedir(), home, "/private/var/folders", "/var/folders"];
  return !candidates.some((path) => hidden.some((folder) => path === folder || path.startsWith(folder.endsWith("/") ? folder : `${folder}/`)));
}

/** The real path of the run folder `makeTempDir` made last in this process: the run that made it is the one that lists the hidden paths next. */
let lastFolder: string | undefined;

/** Makes the run's folder under `parent`, or under `fallback` when `parent` cannot be written (`EPERM`, `EACCES`). */
export async function makeTempDir(parent: string = TEMP_PARENT, fallback: string = tmpdir()): Promise<string> {
  try {
    return await remember(await mkdtemp(join(parent, "fx-agent-")));
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if ((code !== "EPERM" && code !== "EACCES") || !(await usableFallback(fallback))) throw error;
    return await remember(await mkdtemp(join(fallback, "fx-agent-")));
  }
}

/** Notes the new folder under its real path (`/tmp` is a link to `/private/tmp`), the way `hiddenPaths` lists it. */
async function remember(folder: string): Promise<string> {
  lastFolder = await realpath(folder).catch(() => folder);
  return folder;
}

export async function removeTempDir(path: string): Promise<void> {
  if (lastFolder === (await realpath(path).catch(() => path))) lastFolder = undefined;
  await rm(path, { recursive: true, force: true });
}

/** The variable that names one more folder whose entries are hidden like those of `/private/tmp/claude-<uid>` (FIX-88). */
export const EXTRA_SESSIONS_VARIABLE = "FX_EXTRA_SESSIONS_ROOT";

/**
 * The folders whose entries are other sessions' folders: always `/private/tmp/claude-<uid>`, then the folder
 * `FX_EXTRA_SESSIONS_ROOT` names when it is absolute. The variable only adds a folder; it never replaces the default one.
 */
export function sessionRoots(env: Readonly<Record<string, string | undefined>> = process.env, uid: number = process.getuid?.() ?? 0): string[] {
  const roots = [`${TEMP_PARENT}claude-${String(uid)}`];
  const extra = env[EXTRA_SESSIONS_VARIABLE];
  if (extra !== undefined && isAbsolute(extra) && !roots.includes(extra)) roots.push(extra);
  return roots;
}

/**
 * The entries other Claude Code sessions keep under the session folders `roots` (by default `sessionRoots()`), and the
 * run folders of other runs. A run's own folder is never hidden from it: `own`, by default the folder `makeTempDir` made
 * last (a run lists its hidden paths right after it made its folder, with no pause between), is left out; every other
 * run folder, those of runs of this process included, stays hidden.
 */
export async function hiddenPaths(own: string | undefined = lastFolder, roots: readonly string[] = sessionRoots()): Promise<string[]> {
  const ownReal = own === undefined ? undefined : await realpath(own).catch(() => own);
  const sessions: string[] = [];
  for (const folder of roots) sessions.push(...(await readdir(folder).catch(() => [])).map((name) => join(folder, name)));
  const runs = (await readdir(TEMP_PARENT).catch(() => [])).filter((name) => name.startsWith("fx-agent-")).map((name) => join(TEMP_PARENT, name));
  return [...sessions, ...runs].filter((path) => path !== ownReal);
}
