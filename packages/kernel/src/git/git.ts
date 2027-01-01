import { execFile, spawn } from "node:child_process";
import { lstat, readdir, readFile, realpath } from "node:fs/promises";
import { basename, dirname, join, resolve as resolvePath } from "node:path";
import { gated } from "../engine/running.ts";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import { takeLockIn } from "../state/held-lock.ts";
import { gitSafetyArgs, nestedRepoProblems, worktreeGitProblems, worktreeListUse, worktreeOf, type DotGitEntry, type WorktreeListUse } from "../story/worktree-git.ts";

export interface GitResult {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

/** What a failed git said of itself; one that said nothing gives its exit code, so that no refusal is left without a reason. */
export const gitFailure = ({ code, stderr }: GitResult): string => stderr.trim() || `git ended with code ${String(code)}`;

/** The standard error of a git that gave no exit status, with what happened to it: git itself could not say it. */
const withReason = (stderr: string, reason: string): string => [stderr.trim(), reason].filter((line) => line !== "").join("\n");

async function readDotGit(worktree: string): Promise<{ entry: DotGitEntry; gitDir: string | undefined; backPointer: string | undefined }> {
  const path = join(worktree, ".git");
  const info = await lstat(path).catch(() => undefined);
  if (info === undefined) return { entry: undefined, gitDir: undefined, backPointer: undefined };
  if (info.isSymbolicLink()) return { entry: { kind: "link" }, gitDir: undefined, backPointer: undefined };
  if (info.isDirectory()) return { entry: { kind: "folder" }, gitDir: undefined, backPointer: undefined };
  const text = await readFile(path, "utf8").catch(() => "");
  const named = /^gitdir: (.+?)\n?$/.exec(text)?.[1];
  const gitDir = named === undefined ? undefined : await realpath(resolvePath(worktree, named)).catch(() => undefined);
  const backPointer = gitDir === undefined ? undefined : await readFile(join(gitDir, "gitdir"), "utf8").then((value) => value.trim(), () => undefined);
  return { entry: { kind: "file", text }, gitDir, backPointer };
}

/**
 * One `WORKTREE_GIT_TAMPERED` problem when `path`, a story worktree or a path in one, does not lead to that worktree:
 * its folder is not a real folder, or a link on the way leads out of it. The folder that holds the worktrees is the
 * user's own and may be reached through a link. `undefined` for any other path, and for a worktree that does not exist.
 */
export async function worktreeFolderProblem(path: string): Promise<Problem | undefined> {
  const given = resolvePath(path);
  const place = worktreeOf(given);
  if (place === undefined) return undefined;
  const info = await lstat(place.worktree).catch(() => undefined);
  if (info === undefined) return undefined;
  const own = join(await realpath(dirname(place.worktree)), basename(place.worktree));
  const found = await realpath(given).catch(() => undefined);
  if (info.isDirectory() && (found === undefined || found === own || found.startsWith(`${own}/`))) return undefined;
  return problem("WORKTREE_GIT_TAMPERED", `${given} does not lead to a real folder of the worktree ${place.worktree}`, 1);
}

const WORKTREE_LOCK_WAIT_MS = 60_000;
export const LIST_LOCK_HELD = "the lock of the list of worktrees is still held";

/** The common directory is one for the main checkout and all its worktrees, and so is the lock. */
const takeListLock = (common: string, waitMs: number): ReturnType<typeof takeLockIn> => takeLockIn(join(common, "fx-locks"), "worktrees", waitMs);

const commonDirOf = (cwd: string, deadline?: number): Promise<GitResult> => run(["rev-parse", "--path-format=absolute", "--git-common-dir"], cwd, {}, deadline);

const isThere = (path: string): Promise<boolean> => lstat(path).then(() => true, () => false);

/** A command with nothing to remove or unlock fails without writing anything: it takes no lock, which all stages share. */
async function hasTarget(use: WorktreeListUse, cwd: string, common: string, deadline: number | undefined): Promise<boolean> {
  if (use.kind === "always") return true;
  if (use.kind === "branch") return (await run(["rev-parse", "--verify", "--quiet", `refs/heads/${use.name}`], cwd, {}, deadline)).code === 0;
  const entry = join(common, "worktrees", basename(use.path));
  if (use.kind === "unlock") return isThere(join(entry, "locked"));
  return (await isThere(resolvePath(cwd, use.path))) || (await isThere(entry));
}

/** Git does not lock its list of worktrees: a `prune` or `remove` can take away the entry another `add` is writing. */
async function withWorktreeListLock(use: WorktreeListUse, cwd: string, deadline: number | undefined, action: () => Promise<GitResult>): Promise<GitResult> {
  // Outside a repository git fails by itself.
  const found = await commonDirOf(cwd, deadline);
  const common = found.stdout.trim();
  if (found.code !== 0 || !(await hasTarget(use, cwd, common, deadline))) return action();
  const held = await takeListLock(common, deadline === undefined ? WORKTREE_LOCK_WAIT_MS : deadline - Date.now());
  if (held === undefined) return { code: 1, stdout: "", stderr: LIST_LOCK_HELD };
  try {
    return await action();
  } finally {
    held.release();
  }
}

/** Git in the main checkout whose lock of the list of worktrees is already held: it takes none. */
export type LockedGit = (args: readonly string[], env?: Readonly<Record<string, string>>) => Promise<GitResult>;

/**
 * Runs `action` under the lock of the list of worktrees of the main checkout `root`, so that what it checks there is
 * still so when it removes: a wait for the lock comes before the check. Inside it, a change of the list goes through
 * `locked`, as `git` would wait for the lock its own process holds. Undefined when the lock is still held after `waitMs`.
 */
export async function holdingWorktreeList<T>(root: string, action: (locked: LockedGit) => Promise<T>, waitMs: number = WORKTREE_LOCK_WAIT_MS): Promise<T | undefined> {
  const found = await commonDirOf(root);
  if (found.code !== 0) throw new Error(`the repository of ${root} cannot be read: ${gitFailure(found)}`);
  const held = await takeListLock(found.stdout.trim(), waitMs);
  if (held === undefined) return undefined;
  try {
    return await action(async (args, env = {}) => run([...gitSafetyArgs(await hooksDirOf(root)), ...args], root, env));
  } finally {
    held.release();
  }
}

async function refuseMovedFolder(cwd: string): Promise<void> {
  const moved = await worktreeFolderProblem(cwd);
  if (moved !== undefined) throw new Error(`${moved.code}: ${moved.message}`);
}

type StoryWorktree = NonNullable<ReturnType<typeof worktreeOf>>;

/** The story worktree that `cwd` is, if it is one, and the arguments that each run of git there starts with. */
async function placeOf(cwd: string, deadline?: number): Promise<{ readonly place: StoryWorktree | undefined; readonly safety: readonly string[] }> {
  await refuseMovedFolder(cwd);
  const place = worktreeOf(await realpath(cwd).catch(() => cwd));
  const safety = gitSafetyArgs(await hooksDirOf(place?.root ?? cwd, deadline));
  return { place, safety };
}

/**
 * Runs git in `cwd`, with `env` added to the environment; never throws on a non-zero exit. In a story worktree, git
 * runs only on the worktree's own repository (`GIT_DIR`), and rejects with `WORKTREE_GIT_TAMPERED` when `.git` was redirected
 * or when the worktree folder is no longer a real folder.
 * A git still running at `deadline` (a `Date.now()` value) is killed. With `signal`, git runs in a group of its own,
 * and the whole group (a transport and what it started) is killed at the deadline or when the signal aborts.
 */
export async function git(args: readonly string[], cwd: string, env: Readonly<Record<string, string>> = {}, deadline?: number, encoding: BufferEncoding = "utf8", signal?: AbortSignal): Promise<GitResult> {
  const { place, safety } = await placeOf(cwd, deadline);
  if (signal !== undefined && place === undefined) return runGroup([...safety, ...args], cwd, env, signal, deadline);
  if (place === undefined) {
    const plain = (): Promise<GitResult> => run([...safety, ...args], cwd, env, deadline, encoding);
    const use = worktreeListUse(args);
    return use === undefined ? plain() : withWorktreeListLock(use, cwd, deadline, plain);
  }
  const own = await ownRepository(place);
  return run([...safety, ...own.args, ...args], cwd, { ...env, ...own.env }, deadline, encoding);
}

/**
 * Gives a function that runs git in `cwd` as `git` does, for many runs one after the other. The repository of the worktree
 * is looked at once, here, since that reads all its folders, and each run stays on it; that the worktree folder is still a
 * real folder is looked at before each run.
 */
export async function gitIn(cwd: string): Promise<(args: readonly string[]) => Promise<GitResult>> {
  const { place, safety } = await placeOf(cwd);
  const own = place === undefined ? { args: [], env: {} } : await ownRepository(place);
  return async (args) => {
    await refuseMovedFolder(cwd);
    return run([...safety, ...own.args, ...args], cwd, own.env);
  };
}

/** What keeps git on the worktree's own repository; rejects when `.git` was redirected or a repository is nested in the worktree. */
async function ownRepository(place: StoryWorktree): Promise<{ readonly args: readonly string[]; readonly env: Readonly<Record<string, string>> }> {
  const found = await readDotGit(place.worktree);
  const problems = worktreeGitProblems({ ...place, dotGit: found.entry, gitDir: found.gitDir, backPointer: found.backPointer });
  if (problems.length > 0 || found.gitDir === undefined) throw new Error(`${problems[0]?.code ?? "WORKTREE_GIT_TAMPERED"}: ${problems[0]?.message ?? place.worktree}`);
  const nested = nestedRepoProblems({
    worktree: place.worktree,
    nestedGitPaths: await nestedGitPaths(place.worktree),
    gitmodules: await readFile(join(place.worktree, ".gitmodules"), "utf8").catch(() => undefined),
    rootGitmodules: await readFile(join(place.root, ".gitmodules"), "utf8").catch(() => undefined),
  });
  if (nested[0] !== undefined) throw new Error(`${nested[0].code}: ${nested[0].message}`);
  return { args: ["-c", "diff.ignoreSubmodules=all"], env: { GIT_DIR: found.gitDir, GIT_WORK_TREE: place.worktree } };
}

const hooksDirs = new Map<string, Promise<string>>();

/** The hooks folder git runs for the main checkout `folder`, found once per folder; `/dev/null` when `folder` is no repository. */
export function hooksDirOf(folder: string, deadline?: number): Promise<string> {
  let found = hooksDirs.get(folder);
  if (found === undefined) {
    found = run(["rev-parse", "--path-format=absolute", "--git-path", "hooks"], folder, {}, deadline).then((result) => {
      // An answer cut short by the deadline says nothing about the folder.
      if (deadline !== undefined && Date.now() >= deadline) hooksDirs.delete(folder);
      return result.code === 0 && result.stdout.trim() !== "" ? result.stdout.trim() : "/dev/null";
    });
    hooksDirs.set(folder, found);
  }
  return found;
}

/** Every entry named `.git` below the top of `worktree`, without following links and leaving out the top's own. */
async function nestedGitPaths(worktree: string): Promise<string[]> {
  const found: string[] = [];
  const walk = async (folder: string): Promise<void> => {
    const entries = await readdir(folder, { withFileTypes: true }).catch(() => null);
    if (entries === null) {
      // A folder that cannot be read may hide a nested repository: treat it as one.
      if (folder !== worktree) found.push(join(folder, ".git"));
      return;
    }
    await Promise.all(entries.map(async (entry) => {
      const path = join(folder, entry.name);
      if (entry.name.toLowerCase() === ".git") {
        if (folder !== worktree) found.push(path);
      } else if (entry.isDirectory()) await walk(path);
    }));
  };
  await walk(worktree);
  return found.sort();
}

function run(args: readonly string[], cwd: string, env: Readonly<Record<string, string>>, deadline?: number, encoding: BufferEncoding = "utf8"): Promise<GitResult> {
  const limit = deadline === undefined ? {} : { timeout: Math.max(1, deadline - Date.now()), killSignal: "SIGKILL" as const };
  return gated(() => new Promise((resolve) => {
    execFile("git", [...args], { cwd, env: { ...process.env, ...env }, encoding, maxBuffer: 64 * 1024 * 1024, ...limit }, (error, stdout, stderr) => {
      if (error === null || typeof error.code === "number") resolve({ code: error === null ? 0 : Number(error.code), stdout, stderr });
      // killed, cut because it wrote too much, or never started
      else resolve({ code: 1, stdout, stderr: withReason(stderr, error.signal === undefined ? error.message : `git was killed by ${error.signal}`) });
    });
  }));
}

const DRAIN_MS = 500;

function runGroup(args: readonly string[], cwd: string, env: Readonly<Record<string, string>>, signal: AbortSignal, deadline?: number): Promise<GitResult> {
  return gated(() => new Promise((resolve) => {
    if (signal.aborted) {
      resolve({ code: 1, stdout: "", stderr: "aborted" });
      return;
    }
    const child = spawn("git", [...args], { cwd, env: { ...process.env, ...env }, detached: true, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    let cut = "";
    let drain: NodeJS.Timeout | undefined;
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString();
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    const kill = (reason: string): void => {
      cut = reason;
      if (child.pid === undefined) return;
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch {
        // gone meanwhile
      }
    };
    const abort = (): void => {
      kill("aborted");
    };
    signal.addEventListener("abort", abort, { once: true });
    const timer = deadline === undefined ? undefined : setTimeout(kill, Math.max(1, deadline - Date.now()), "no answer before the deadline");
    const settle = (result: GitResult): void => {
      clearTimeout(timer);
      clearTimeout(drain);
      signal.removeEventListener("abort", abort);
      resolve(result);
    };
    child.once("error", (error) => {
      settle({ code: 1, stdout, stderr: error.message });
    });
    const end = (code: number | null, killedBy: NodeJS.Signals | null): void => {
      const said = killedBy === null ? stderr : withReason(stderr, `git was killed by ${killedBy}`);
      settle({ code: cut === "" ? (code ?? 1) : 1, stdout, stderr: cut === "" ? said : cut });
    };
    child.once("close", end);
    // A process that left the group may keep the pipes open: git has ended, so only what it wrote is waited for.
    child.once("exit", (code, killedBy) => {
      drain = setTimeout(() => {
        child.stdout.destroy();
        child.stderr.destroy();
        end(code, killedBy);
      }, DRAIN_MS);
    });
  }));
}

/** Runs git and returns its trimmed output; throws when it fails. */
export async function gitOk(args: readonly string[], cwd: string, env: Readonly<Record<string, string>> = {}): Promise<string> {
  const result = await git(args, cwd, env);
  if (result.code !== 0) throw new Error(`git ${args.join(" ")} failed: ${gitFailure(result)}`);
  return result.stdout.trim();
}

export async function branchExists(cwd: string, branch: string): Promise<boolean> {
  return (await git(["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`], cwd)).code === 0;
}
