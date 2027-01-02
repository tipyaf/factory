import { spawn } from "node:child_process";
import { lstat, mkdtemp, readdir, readFile, readlink, realpath, rm, unlink } from "node:fs/promises";
import { availableParallelism, constants, homedir, tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { git, hooksDirOf, worktreeFolderProblem } from "../git/git.ts";
import { worktreeProtectedPaths } from "../story/worktree-git.ts";
import { readLoopConfig, readSchedulerConfig } from "../story/config.ts";
import { hostFolder } from "../story/host-tests.ts";
import { withTestWorkers } from "../story/test-workers.ts";
import { proofEnv, sandboxPath } from "../engine/env.ts";
import { readablePaths, sandboxFacts } from "../engine/sandbox-paths.ts";
import { gated, keepGroup } from "../engine/running.ts";
import { counted } from "./stopwatch.ts";
import { MACHINE_MARK } from "../story/machine-turn.ts";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import { commandEnv, commandSandbox, commandTempRoot, destinationKinds, GIT_FOLDERS, hiddenProblems, linuxMode, netInterfaces, protectedChange, sandboxProblems, type PathEntry, type PathFacts, type SandboxMode } from "../story/sandbox.ts";

export interface CommandResult {
  readonly code: number;
  readonly output: string;
  readonly timedOut?: boolean;
  /** The output passed the limit, and the process group was ended. */
  readonly overLimit?: boolean;
  /** The sandbox refused the command, which did not run or whose result does not count. */
  readonly refused?: boolean;
}

const EXIT_GRACE_MS = 200;

/**
 * Runs `command` with `args` in `cwd`, without a shell; `env` is the process's own when not given. With `limit`, in bytes of
 * output, the process group is ended above it and when the command ends, and a command ended by a signal exits above 128.
 */
export function spawnCommand(command: string, args: readonly string[], cwd: string, env?: Readonly<Record<string, string>>, timeoutMs?: number, limit?: number): Promise<CommandResult> {
  return gated(() => new Promise((resolve) => {
    const detached = timeoutMs !== undefined || limit !== undefined;
    const child = spawn(command, args, { cwd, stdio: ["ignore", "pipe", "pipe"], detached, ...(env === undefined ? {} : { env }) });
    if (detached) keepGroup(child);
    let timedOut = false;
    let overLimit = false;
    const endGroup = (): void => {
      try {
        if (child.pid !== undefined) process.kill(-child.pid, "SIGKILL");
      } catch {
        // The group has exited already.
      }
    };
    const timer = timeoutMs === undefined ? undefined : setTimeout(() => {
      timedOut = true;
      endGroup();
    }, timeoutMs);
    let output = "";
    let size = 0;
    const read = (chunk: Buffer): void => {
      if (limit === undefined) {
        output += chunk.toString();
        return;
      }
      if (overLimit) return;
      output += chunk.subarray(0, limit - size).toString();
      size += chunk.length;
      if (size <= limit) return;
      overLimit = true;
      endGroup();
    };
    const exitCode = (code: number | null, signal: NodeJS.Signals | null): number =>
      code ?? (limit === undefined || signal === null ? 1 : 128 + constants.signals[signal]);
    let settled = false;
    let grace: NodeJS.Timeout | undefined;
    const finish = (code: number): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(grace);
      child.stdout.destroy();
      child.stderr.destroy();
      resolve({ code, output, ...(timeoutMs === undefined ? {} : { timedOut }), ...(limit === undefined ? {} : { overLimit }) });
    };
    child.stdout.on("data", read);
    child.stderr.on("data", read);
    child.on("error", (error) => {
      clearTimeout(timer);
      if (settled) return;
      settled = true;
      resolve({ code: 127, output: output + error.message });
    });
    // A process left behind may hold the pipes open for ever: the command is over when its own process exits (ADR-0076: a
    // cause, not a duration). The grace only reads what the pipes still hold; `setImmediate` lets one more read happen
    // when this process was too busy to read during the grace.
    child.on("exit", (code, signal) => {
      if (limit !== undefined) endGroup();
      clearTimeout(timer);
      grace = setTimeout(() => {
        setImmediate(() => {
          finish(exitCode(code, signal));
        });
      }, EXIT_GRACE_MS);
    });
    child.on("close", (code, signal) => {
      finish(exitCode(code, signal));
    });
  }));
}

const SANDBOX_EXEC = "/usr/bin/sandbox-exec";
const REFUSED = 126;
const NOT_APPLIED = 71;
const NOT_APPLIED_TEXT = "sandbox_apply: Operation not permitted";
/** A profile that restricts something, as the commands' own does: inside another sandbox only a restricting profile fails to apply, a bare `allow default` does not. */
const PROBE_PROFILE = '(version 1)(allow default)(deny file-write* (literal "/private/var/empty/fx-sandbox-probe"))';

type Mode = SandboxMode;

const unavailable = (message: string): Mode => ({ kind: "refused", problems: [problem("ENGINE_SANDBOX_UNAVAILABLE", message, 1)] });

/** The facts `linuxMode` decides on, read once: the S-1 problems, the uid map, the home listing and the interfaces of this process's network namespace. */
async function detectLinuxMode(): Promise<Mode> {
  const facts = await sandboxFacts();
  const home = await realpath(homedir()).catch(() => homedir());
  const homeEntries = await readdir(home).then((names) => names.length, () => null);
  const uidMap = await readFile("/proc/self/uid_map", "utf8").catch(() => null);
  const net = await readFile("/proc/self/net/dev", "utf8").then(netInterfaces, () => null);
  return linuxMode({ problems: sandboxProblems({ platform: "linux", sandboxExec: facts.sandboxExec, linux: facts.linux }, "command"), uidMap, homeEntries, netInterfaces: net });
}

async function detectMode(): Promise<Mode> {
  if (process.platform === "linux") return detectLinuxMode();
  const probe = await spawnCommand(SANDBOX_EXEC, ["-p", PROBE_PROFILE, "/usr/bin/true"], process.cwd(), proofEnv(process.env));
  if (probe.code === 0) return { kind: "profile" };
  if (probe.code !== NOT_APPLIED || !probe.output.includes(NOT_APPLIED_TEXT)) {
    return unavailable(`the sandbox probe failed with code ${String(probe.code)}: ${probe.output.trim().split("\n")[0] ?? ""}`);
  }
  return nestedMode();
}

/** The mode inside a sandbox already: commands inherit it when it hides the home folder, and do not run otherwise. */
async function nestedMode(): Promise<Mode> {
  const home = await realpath(homedir()).catch(() => homedir());
  const listing = await spawnCommand("/bin/ls", [home], process.cwd(), proofEnv(process.env));
  if (listing.code === 0) return unavailable("the kernel runs in a sandbox that can read the home folder");
  return { kind: "inherit" };
}

/** The mode of this process, found once before the first command. */
let mode: Promise<Mode> | undefined;

function processMode(): Promise<Mode> {
  mode ??= detectMode();
  return mode;
}

const real = (path: string): Promise<string> => realpath(path).catch(() => path);

/** A path with every link on the way to its real path: a tool reads each link to resolve the path, so each is readable too. */
async function linkChain(path: string): Promise<string[]> {
  const chain = [path];
  for (let hops = 0; hops < 16; hops += 1) {
    const last = chain[chain.length - 1] ?? path;
    const target = await readlink(last).then((link) => resolve(dirname(last), link), () => null);
    if (target === null) break;
    chain.push(target);
  }
  const final = await real(path);
  return chain.includes(final) ? chain : [...chain, final];
}

/** Whether `path` is `folder` or lies below it. */
const inside = (path: string, folder: string): boolean => path === folder || path.startsWith(`${folder}/`);

/**
 * The first path of a link `chain` that lies in one of the `writable` folders when the chain then leads out of them: a
 * link there may have been made by an agent or an earlier command, so its target was chosen by them and must never
 * become a readable path. `undefined` when the chain never leaves the writable folders once inside them.
 */
export function agentLink(chain: readonly string[], writable: readonly string[]): string | undefined {
  let entered: string | undefined;
  for (const path of chain) {
    if (writable.some((folder) => inside(path, folder))) entered ??= path;
    else if (entered !== undefined) return entered;
  }
  return undefined;
}

/**
 * Where Vite and Vitest write their temporary config files and API token when the worktree's `node_modules` is one link to a dependency folder
 * (a worktree made by `linkDependencies` has its own folder, inside the worktree). Only a link target inside one of the `allowed` folders gets them,
 * and those are the folders the command writes anyway: a link to any other folder (the main checkout's dependencies, the home folder) gives a command no folder there.
 */
async function linkedToolCaches(worktree: string, allowed: readonly string[]): Promise<string[]> {
  const modules = join(worktree, "node_modules");
  const linked = await lstat(modules).then((info) => info.isSymbolicLink(), () => false);
  const target = linked ? await real(modules) : "";
  const within = allowed.some((folder) => inside(target, folder));
  return linked && within ? [".vite-temp", ".vitest"].map((folder) => join(target, folder)) : [];
}

/** What `lstat` finds at `path`, never following a link. */
async function entryOf(path: string): Promise<PathEntry> {
  let info;
  try {
    info = await lstat(path, { bigint: false });
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return { path, type: code === "ENOENT" ? "missing" : "unreadable", dev: 0, ino: 0 };
  }
  const type = info.isSymbolicLink() ? "link" : info.isDirectory() ? "dir" : info.isFile() ? "file" : "other";
  return { path, type, dev: info.dev, ino: info.ino };
}

/** For each path strictly inside a writable path, the entries from that writable path (excluded) down to the path, read with `lstat`. */
export async function protectedState(paths: readonly string[], writable: readonly string[]): Promise<PathFacts> {
  const facts: Record<string, PathEntry[]> = {};
  for (const path of paths) {
    const holder = writable.filter((folder) => path !== folder && inside(path, folder)).sort((a, b) => a.length - b.length)[0];
    if (holder === undefined) continue;
    const entries: PathEntry[] = [];
    let stopped = false;
    for (const part of relative(holder, path).split("/")) {
      const last = entries[entries.length - 1];
      const next = join(last?.path ?? holder, part);
      if (last?.type === "unreadable") break;
      const found: PathEntry = stopped ? { path: next, type: "missing", dev: 0, ino: 0 } : await entryOf(next);
      stopped = found.type === "missing";
      entries.push(found);
    }
    facts[path] = entries;
  }
  return facts;
}

/** Carries out the repairs of `protectedChange`, then restores from `HEAD` each changed path the worktree tracks. */
async function repairProtected(worktree: string, changed: readonly string[], repairs: ReturnType<typeof protectedChange>["repairs"], noGit: boolean): Promise<void> {
  for (const repair of repairs) {
    if ("unlink" in repair) await unlink(repair.unlink).catch(() => undefined);
    else await rm(repair.rm, { recursive: true, force: true }).catch(() => undefined);
  }
  if (noGit) return;
  for (const path of changed) {
    const name = relative(worktree, path);
    if (name === "" || name.startsWith("..")) continue;
    try {
      const tracked = await git(["ls-tree", "HEAD", "--", name], worktree);
      if (tracked.code === 0 && tracked.stdout.trim() !== "") await git(["checkout", "HEAD", "--", name], worktree);
    } catch {
      // A worktree whose git cannot run is left as it is; the step already fails on the refusal.
    }
  }
}

/** A folder for a command's reports or temporary files, under the temporary root commands may write to. */
export async function makeCommandTempDir(prefix: string): Promise<string> {
  return real(await mkdtemp(join(commandTempRoot(await real(tmpdir()), process.platform, await real(homedir())), prefix)));
}

const REMOVAL_MS = 2_000;
const REMOVAL_PAUSE_MS = 100;

/**
 * Removes a folder that a command wrote in: one of `makeCommandTempDir`, or the test runner's `.vitest`. A process the
 * command left behind may still write there, so the removal is tried again, for two seconds in all: Node's own retries
 * wait for each entry in turn, a minute for three files that cannot be removed. A refused right is not tried again. It
 * never fails: a folder left there does no harm, while an error here would take the place of the command's result
 * (debt row C-10).
 */
export async function removeCommandTempDir(path: string): Promise<void> {
  const end = Date.now() + REMOVAL_MS;
  for (;;) {
    try {
      await rm(path, { recursive: true, force: true });
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "EACCES" || code === "EPERM" || Date.now() >= end) return;
    }
    await sleep(REMOVAL_PAUSE_MS);
  }
}

/**
 * Runs a command line split on spaces, without a shell, under the Seatbelt profile of `commandSandbox`: it reads the
 * worktree, the dependencies of `root` and the tools, and writes the worktree, its own temporary folder and `scratch`; `readable`, `writable` and `env` add paths and variables.
 * Inside a sandbox already, it runs as is when that sandbox hides the home folder, and not at all otherwise.
 * `root`, the main checkout, comes from the caller and is never guessed from the worktree: without it the command does not run.
 * A readable path reached through a link that lies in a folder the command writes, and leads out of it, refuses the command,
 * and so does a worktree folder that is no longer a real folder.
 */
export async function runSandboxed(line: string, extraArgs: readonly string[], worktree: string, options: { readonly root: string; readonly timeoutMs?: number; readonly scratch?: string; readonly readable?: readonly string[]; readonly writable?: readonly string[]; readonly env?: Readonly<Record<string, string>>; readonly hidden?: readonly string[]; readonly noGit?: true; readonly projectText?: string; readonly limit?: number }): Promise<CommandResult> {
  return counted("checks", async () => {
    const [command = "", ...args] = line.split(/\s+/).filter((part) => part !== "");
    const refuse = (problems: readonly Problem[]): CommandResult => ({ code: REFUSED, refused: true, output: problems.map((item) => `${item.code}: ${item.message}`).join("\n") });
    const root = (options as { readonly root?: unknown }).root;
    if (typeof root !== "string" || !isAbsolute(root)) return refuse([problem("ENGINE_SANDBOX_ROOT_MISSING", "a sandboxed command needs the main checkout as an absolute root; it is never taken from the worktree", 1)]);
    const moved = await worktreeFolderProblem(worktree);
    if (moved !== undefined) return refuse([moved]);
    const current = await processMode();
    if (current.kind === "refused") return refuse(current.problems);
    const hiddenPaths = options.hidden ?? [];
    const unsupported = hiddenProblems({ platform: process.platform, mode: current.kind === "inherit" ? "inherit" : "profile", hidden: hiddenPaths, used: [] });
    if (unsupported.length > 0) return refuse(unsupported);
    // the caller's text, else the main checkout's file: the ceiling says how the test runs share the cores
    const rootText = options.projectText ?? (await readFile(join(root, ".factory", "project.yaml"), "utf8").catch(() => ""));
    const ownEnv = withTestWorkers(process.env, readSchedulerConfig(rootText).maxParallel, availableParallelism());
    if (current.kind === "inherit") return spawnCommand(command, [...args, ...extraArgs], worktree, commandEnv(proofEnv(ownEnv), { ...options.env, ...MACHINE_MARK }), options.timeoutMs, options.limit);
    // A worktree that does not exist starts no process: the spawn fails with code 127.
    if (!(await lstat(worktree).then(() => true, () => false))) return spawnCommand(command, [...args, ...extraArgs], worktree, undefined, options.timeoutMs);
    const extraWritable = await Promise.all((options.writable ?? []).map(real));
    const chains = await Promise.all([...(await readablePaths(root, process.env["PATH"] ?? "")), ...(options.readable ?? [])].map(linkChain));
    const home = await real(homedir());
    const tempDir = await makeCommandTempDir("fx-cmd-");
    try {
      const realWorktree = await real(worktree);
      const roots = await Promise.all([worktree, tempDir, ...(options.scratch === undefined ? [] : [options.scratch])].map(real));
      const writtenFolders = [...new Set([resolve(worktree), ...roots, ...extraWritable])];
      const followed = chains.flatMap((chain) => {
        const link = agentLink(chain, writtenFolders);
        return link === undefined ? [] : [problem("ENGINE_SANDBOX_LINK_REFUSED", `the sandbox must not follow ${link}: a link in a folder the command can write leads out of it`, 1)];
      });
      if (followed.length > 0) return refuse(followed);
      const readable = [...new Set(chains.flat())];
      const noGit = options.noGit === true;
      const projectText = noGit && options.projectText === undefined ? "" : rootText;
      const hosts = Object.values(readLoopConfig(projectText).components).map((component) => join(realWorktree, hostFolder(component.path)));
      const protectedPaths = [join(realWorktree, ".git"), ...hosts, ...worktreeProtectedPaths({ root: await real(root), worktree: realWorktree, hooksDir: noGit ? join(await real(root), ".git", "hooks") : await hooksDirOf(await real(root)) })];
      const writable = [...roots, ...extraWritable, ...(await linkedToolCaches(worktree, roots))];
      const env = { ...ownEnv, PATH: sandboxPath(process.env["PATH"] ?? "", home, readable) };
      const unusable = hiddenProblems({ platform: process.platform, mode: "profile", hidden: hiddenPaths, used: [realWorktree, ...roots, ...writable, ...protectedPaths] });
      if (unusable.length > 0) return refuse(unusable);
      const facts = await sandboxFacts();
      const gitRealPaths = Object.fromEntries(await Promise.all(GIT_FOLDERS.map(async (folder) => [folder, await real(folder)] as const)));
      const onLinux = process.platform === "linux";
      const destinations = onLinux ? destinationKinds(await protectedState([...readable, ...writable, ...protectedPaths], writable)) : undefined;
      const before = onLinux ? await protectedState(protectedPaths, writable) : {};
      const sandbox = commandSandbox({
        workdir: realWorktree,
        destinations,
        platform: process.platform,
        sandboxExec: facts.sandboxExec,
        linux: facts.linux,
        home,
        uid: process.getuid?.() ?? 0,
        readablePaths: readable,
        writablePaths: writable,
        protectedPaths,
        argv: [command, ...args, ...extraArgs],
        env,
        tempDir,
        hidden: hiddenPaths,
        gitRealPaths,
      });
      if ("problems" in sandbox) return refuse(sandbox.problems);
      const [program = SANDBOX_EXEC, ...rest] = sandbox.argv;
      const result = await spawnCommand(program, rest, worktree, commandEnv(sandbox.env, options.env ?? {}), options.timeoutMs, options.limit);
      if (!onLinux) return result;
      const change = protectedChange(before, await protectedState(protectedPaths, writable));
      if (change.problems.length === 0) return result;
      await repairProtected(realWorktree, change.changed, change.repairs, noGit);
      return refuse(change.problems);
    } finally {
      await removeCommandTempDir(tempDir);
    }
  });
}
