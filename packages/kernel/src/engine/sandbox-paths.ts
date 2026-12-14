import { existsSync } from "node:fs";
import { mkdtemp, readdir, realpath, rm, stat } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { delimiter, dirname, isAbsolute, join } from "node:path";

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

/** Whether a run folder may be made under `fallback`: absolute, outside the home folder and outside `/private/var/folders`. */
function usableFallback(fallback: string): boolean {
  if (!isAbsolute(fallback)) return false;
  const hidden = [homedir(), "/private/var/folders", "/var/folders"];
  return !hidden.some((folder) => fallback === folder || fallback.startsWith(folder.endsWith("/") ? folder : `${folder}/`));
}

/** Makes the run's folder under `parent`, or under `fallback` when `parent` cannot be written (`EPERM`, `EACCES`). */
export async function makeTempDir(parent: string = TEMP_PARENT, fallback: string = tmpdir()): Promise<string> {
  try {
    return await mkdtemp(join(parent, "fx-agent-"));
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if ((code !== "EPERM" && code !== "EACCES") || !usableFallback(fallback)) throw error;
    return mkdtemp(join(fallback, "fx-agent-"));
  }
}

export async function removeTempDir(path: string): Promise<void> {
  await rm(path, { recursive: true, force: true });
}

/** The entries other Claude Code sessions keep under `/private/tmp/claude-<uid>`, and the run folders of other runs, when the run starts. */
export async function hiddenPaths(): Promise<string[]> {
  const folder = `${TEMP_PARENT}claude-${String(process.getuid?.() ?? 0)}`;
  const sessions = (await readdir(folder).catch(() => [])).map((name) => join(folder, name));
  const runs = (await readdir(TEMP_PARENT).catch(() => [])).filter((name) => name.startsWith("fx-agent-")).map((name) => join(TEMP_PARENT, name));
  return [...sessions, ...runs];
}
