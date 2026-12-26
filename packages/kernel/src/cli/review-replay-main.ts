// The proofs of a review, run again. It runs in the box, from a checkout of `main` installed apart.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { chmod, lstat, mkdir, readdir, readFile, readlink, rm, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { promisify } from "node:util";
import { baseCanRun, proofResult, type ReplayRequest } from "../check/review-proof.ts";
import type { ReplayRun } from "../check/review-shape.ts";
import { removeTempDir } from "../engine/sandbox-paths.ts";
import { makeCommandTempDir, removeCommandTempDir, runSandboxed } from "../loop/sandboxed.ts";

export interface ReplayLimits {
  readonly seconds: number;
  readonly bytes: number;
}

export interface ReplayInput {
  /** The folder of the review, with `repo/` and perhaps `installed/`. */
  readonly folder: string;
  /** The merge base. */
  readonly base: string;
  readonly runs: readonly ReplayRequest[];
  readonly limits?: ReplayLimits;
}

const LIMITS: ReplayLimits = { seconds: 120, bytes: 1024 * 1024 };
const CHECKOUT = resolve(import.meta.dirname, "../../../..");

const exec = promisify(execFile);

async function gitBytes(copy: string, args: readonly string[]): Promise<Buffer> {
  const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_OPTIONAL_LOCKS: "0" };
  const options = { cwd: copy, env, encoding: "buffer", maxBuffer: 256 * 1024 * 1024 } as const;
  return (await exec("git", ["--no-replace-objects", "-c", "core.fsmonitor=false", ...args], options)).stdout;
}

const nulList = (bytes: Buffer): string[] => bytes.toString("utf8").split("\0").filter((item) => item !== "");

const changedPaths = async (copy: string, base: string): Promise<string[]> =>
  nulList(await gitBytes(copy, ["diff", "--name-only", "-z", "--no-renames", "--ignore-submodules=none", base, "HEAD", "--"]));

/** Puts the changed files back as they are in the merge base; the other files of the copy stay. */
async function putBack(copy: string, base: string, paths: readonly string[]): Promise<void> {
  // All are removed first: a file of one version may be a folder of the other.
  for (const path of paths) await rm(join(copy, path), { recursive: true, force: true });
  for (const path of paths) {
    const [entry = ""] = nulList(await gitBytes(copy, ["ls-tree", "-z", "--full-tree", base, "--", `:(literal)${path}`]));
    const [mode, type, id] = entry.split(/[ \t]/);
    if (type !== "blob" || id === undefined) continue;
    const file = join(copy, path);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, await gitBytes(copy, ["cat-file", "blob", id]));
    if (mode === "100755") await chmod(file, 0o755);
  }
}

/** What a file holds, and whether its owner may run it: the only part of a mode that a commit keeps. */
async function fileState(path: string): Promise<string> {
  const { mode } = await lstat(path);
  return `${(mode & 0o100) === 0 ? "file" : "program"} ${createHash("sha256").update(await readFile(path)).digest("hex")}`;
}

/** Each file and link of the copy with its state, but for the dependencies and what git keeps. */
async function contents(copy: string, folder = copy, found = new Map<string, string>()): Promise<Map<string, string>> {
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    if (entry.name === ".git" || entry.name === "node_modules") continue;
    const path = join(folder, entry.name);
    if (entry.isDirectory()) await contents(copy, path, found);
    else if (entry.isSymbolicLink()) found.set(relative(copy, path), `-> ${await readlink(path)}`);
    else if (entry.isFile()) found.set(relative(copy, path), await fileState(path));
  }
  return found;
}

interface Ran {
  readonly exit: number;
  readonly output: string;
  readonly timed_out: boolean;
  readonly over_limit: boolean;
}

/** Removes what a command wrote, also when it left a process that still writes or a folder that is read only. */
async function removeWritten(path: string): Promise<void> {
  await removeCommandTempDir(path);
  await removeTempDir(path);
}

/** One command at the root of the copy, with an empty `$TMPDIR`. A sandbox that refuses it is a failure of the box. */
async function shell(command: string, copy: string, parent: string, limits: ReplayLimits): Promise<Ran> {
  const tmp = join(parent, "tmp");
  await removeWritten(tmp);
  await mkdir(tmp);
  const options = { root: CHECKOUT, noGit: true, timeoutMs: limits.seconds * 1000, limit: limits.bytes, scratch: tmp, env: { TMPDIR: tmp } } as const;
  const result = await runSandboxed("bash -c", [command], copy, options);
  if (result.refused === true) throw new Error(result.output);
  return { exit: result.code, output: result.output, timed_out: result.timedOut === true, over_limit: result.overLimit === true };
}

const notRun = (output: string): ReplayRun => ({ result: "cannot tell", exit: null, seconds: 0, output });

async function inCopy({ folder, base, limits = LIMITS }: ReplayInput, { command, state }: ReplayRequest, parent: string): Promise<ReplayRun> {
  const source = [join(folder, "installed"), join(folder, "repo")].find((path) => existsSync(path));
  if (source === undefined) throw new Error(`there is no clone in ${folder}`);
  const copy = join(parent, "copy");
  await exec("cp", ["-R", source, copy]);
  await exec("chmod", ["-R", "u+w", copy]);
  if (state === "base") {
    const paths = await changedPaths(copy, base);
    if (!baseCanRun(paths)) return notRun("the change touches a lockfile or a package.json: the merge base cannot run with these dependencies");
    await putBack(copy, base, paths);
  } else if (state !== "head") {
    const before = await contents(copy);
    const repaired = await shell(state.change, copy, parent, limits);
    const after = await contents(copy).catch(() => undefined);
    if (after === undefined) return notRun(`the change of the state left a file or a folder that cannot be read\n${repaired.output}`);
    const changed = [...new Set([...before.keys(), ...after.keys()])].filter((path) => before.get(path) !== after.get(path));
    const { files = changed } = state;
    if (repaired.exit !== 0 || repaired.timed_out || repaired.over_limit || !changed.some((path) => files.includes(path))) {
      return notRun(`the change of the state did not exit with 0, or changed no file that it must\n${repaired.output}`);
    }
  }
  const started = Date.now();
  const ran = await shell(command, copy, parent, limits);
  const exit = ran.timed_out || ran.over_limit ? null : ran.exit;
  const result = proofResult({ exit, started: true, timed_out: ran.timed_out, over_limit: ran.over_limit });
  return { result, exit, seconds: (Date.now() - started) / 1000, output: ran.output };
}

/** Each run in a new copy of the installed head, or of the clone, one after another. */
export async function replayRuns(input: ReplayInput): Promise<readonly ReplayRun[]> {
  const results: ReplayRun[] = [];
  for (const run of input.runs) {
    const parent = await makeCommandTempDir("fx-replay-");
    try {
      results.push(await inCopy(input, run, parent));
    } finally {
      await removeWritten(parent);
    }
  }
  return results;
}

async function main(folder: string): Promise<void> {
  const base = (await readFile(join(folder, "base"), "utf8")).trim();
  const runs = JSON.parse(await readFile(join(folder, "runs.json"), "utf8")) as readonly ReplayRequest[];
  process.stdout.write(JSON.stringify(await replayRuns({ folder, base, runs })));
}

if (import.meta.main) await main(process.argv[2] ?? "");
