import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { accessSync, constants, existsSync } from "node:fs";
import { lstat, mkdtemp, open, readdir, realpath, rm, stat } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { basename, delimiter, dirname, isAbsolute, join, resolve } from "node:path";
import { folderOpenFlags, openFolderPath, removalWarning, unlockMayHelp } from "../story/run-folder.ts";
import { bwrapBaseArgs, tempParent, type LinuxFacts, type SandboxFactsInput, type ToolFacts } from "../story/sandbox.ts";
import { agentEnv, proofEnv, sandboxPath } from "./env.ts";

/** The `/usr/bin/sandbox-exec` check of `sandboxProblems`. */
export function hasSandboxExec(): boolean {
  return existsSync("/usr/bin/sandbox-exec");
}

const BWRAP = "/usr/bin/bwrap";
const SOCAT = "/usr/bin/socat";
const PROBE_TIMEOUT_MS = 10_000;

/** What the Linux sandbox check needs, gathered once: the facts of `sandboxProblems` and the probe's arguments. */
export interface SandboxFacts {
  readonly sandboxExec: boolean;
  readonly linux: Omit<LinuxFacts, "agentTools"> | undefined;
  readonly probeArgs: string[];
}

/** The real file behind `fixed`; null when it is absent. */
export async function toolFacts(fixed: string): Promise<ToolFacts | null> {
  try {
    const path = await realpath(fixed);
    const info = await lstat(path);
    return { path, uid: info.uid, mode: info.mode, file: info.isFile() };
  } catch {
    return null;
  }
}

function run(program: string, args: readonly string[]): Promise<{ code: number; output: string } | null> {
  return new Promise((done) => {
    execFile(program, args, { env: proofEnv(process.env), timeout: PROBE_TIMEOUT_MS, encoding: "utf8" }, (error, stdout, stderr) => {
      const output = `${stdout}${stderr}`;
      const code = error === null ? 0 : (error as { code?: unknown }).code;
      if (error === null) done({ code: 0, output: stdout });
      else if (typeof code === "number") done({ code, output });
      else done(error.killed ? { code: 124, output } : null);
    });
  });
}

const nonce = randomBytes(8).toString("hex");

async function gather(): Promise<SandboxFacts> {
  const sandboxExec = hasSandboxExec();
  if (process.platform !== "linux") return { sandboxExec, linux: undefined, probeArgs: [] };
  const [bwrap, socat] = [await toolFacts(BWRAP), await toolFacts(SOCAT)];
  if (bwrap === null || socat === null) return { sandboxExec, linux: { bwrap, socat, version: null, probe: null }, probeArgs: [] };
  const version = (await run(BWRAP, ["--version"]))?.output.split("\n")[0] ?? null;
  const probeArgs = [...bwrapBaseArgs(), "--", "/bin/echo", nonce];
  const result = await run(BWRAP, probeArgs);
  return { sandboxExec, linux: { bwrap, socat, version, probe: result === null ? null : { ...result, nonce } }, probeArgs: result === null ? [] : probeArgs };
}

let cached: Promise<SandboxFacts> | undefined;

/** The facts `sandboxProblems` needs, gathered once per process: fixed absolute paths only, never a `PATH` lookup. */
export function sandboxFacts(): Promise<SandboxFacts> {
  cached ??= gather();
  return cached;
}

/** The input of `sandboxProblems` for an agent run that gets `pathVariable`: the facts, and on Linux the agent's lookup. */
export async function agentSandboxInput(pathVariable: string): Promise<SandboxFactsInput> {
  const facts = await sandboxFacts();
  const base = { platform: process.platform, sandboxExec: facts.sandboxExec };
  if (facts.linux === undefined) return base;
  return { ...base, linux: { ...facts.linux, agentTools: await agentToolPaths(pathVariable) } };
}

/** The `PATH` an agent run gets from `env`: `agentEnv` then `sandboxPath`, as `buildInvocation` computes it. */
export function agentPathOf(env: Readonly<Record<string, string | undefined>>, readable: readonly string[]): string {
  const kept = agentEnv(env);
  return sandboxPath(kept["PATH"] ?? "", kept["HOME"], readable);
}

function isExecutableFile(path: string): boolean {
  try {
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * Where Claude Code's `PATH` lookup lands for `bwrap` and `socat`, as real paths. An empty or relative entry met before
 * both are found stops the lookup (`unsafeEntry`), and each tool not found yet is `null`.
 */
export async function agentToolPaths(pathVariable: string): Promise<{ bwrap: string | null; socat: string | null; unsafeEntry?: string }> {
  const found: { bwrap: string | null; socat: string | null; unsafeEntry?: string } = { bwrap: null, socat: null };
  for (const folder of pathVariable.split(delimiter)) {
    if (found.bwrap !== null && found.socat !== null) break;
    if (folder === "" || !isAbsolute(folder)) {
      found.unsafeEntry = folder;
      break;
    }
    for (const name of ["bwrap", "socat"] as const) {
      const path = join(folder, name);
      if (found[name] === null && (await isFile(path)) && isExecutableFile(path)) found[name] = await realpath(path).catch(() => null);
    }
  }
  return found;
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
export async function makeTempDir(parent: string = tempParent(process.platform), fallback: string = tmpdir()): Promise<string> {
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

/** Gives the folder at `path`, then each folder below it, the mode 0700; a folder that refuses is passed over. */
async function unlockFolders(path: string): Promise<void> {
  const handle = await open(path, folderOpenFlags(process.platform)).catch(() => null);
  if (handle === null) return;
  try {
    // through the handle: the path may lead elsewhere by now
    await handle.chmod(0o700);
    const folder = openFolderPath(process.platform, handle.fd, path);
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      if (entry.isDirectory()) await unlockFolders(join(folder, entry.name));
    }
  } catch {
    // the removal that follows reports what stays
  } finally {
    await handle.close().catch(() => undefined);
  }
}

async function removalFailure(path: string): Promise<{ code: string | undefined } | null> {
  try {
    await rm(path, { recursive: true, force: true });
    return null;
  } catch (error) {
    return { code: (error as NodeJS.ErrnoException).code };
  }
}

/** Removes a run folder, locked folders included; never rejects, so the result of the run is kept: `warn` gets what stays. */
export async function removeTempDir(path: string, warn: (text: string) => void = (text) => void process.stderr.write(text)): Promise<void> {
  if (lastFolder === (await realpath(path).catch(() => path))) lastFolder = undefined;
  let failure = await removalFailure(path);
  if (failure !== null && unlockMayHelp(failure.code)) {
    // the real parent, then the name: the agent can replace its run folder with a link, not the parent
    const parent = await realpath(dirname(path)).catch(() => null);
    if (parent !== null) await unlockFolders(join(parent, basename(path)));
    failure = await removalFailure(path);
  }
  if (failure !== null) warn(removalWarning(path, failure.code));
}

/** The variable that names one more folder whose entries are hidden like those of `/private/tmp/claude-<uid>` (FIX-88). */
export const EXTRA_SESSIONS_VARIABLE = "FX_EXTRA_SESSIONS_ROOT";

/**
 * The folders whose entries are other sessions' folders: always `/private/tmp/claude-<uid>`, then the folder
 * `FX_EXTRA_SESSIONS_ROOT` names when it is absolute. The variable only adds a folder; it never replaces the default one.
 */
export function sessionRoots(env: Readonly<Record<string, string | undefined>> = process.env, uid: number = process.getuid?.() ?? 0, platform: string = process.platform): string[] {
  const roots = [`${tempParent(platform)}claude-${String(uid)}`];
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
export async function hiddenPaths(own: string | undefined = lastFolder, roots: readonly string[] = sessionRoots(), platform: string = process.platform): Promise<string[]> {
  const parent = tempParent(platform);
  const ownReal = own === undefined ? undefined : await realpath(own).catch(() => own);
  const sessions: string[] = [];
  for (const folder of roots) sessions.push(...(await readdir(folder).catch(() => [])).map((name) => join(folder, name)));
  const runs = (await readdir(parent).catch(() => [])).filter((name) => name.startsWith("fx-agent-")).map((name) => join(parent, name));
  return [...sessions, ...runs].filter((path) => path !== ownReal);
}
