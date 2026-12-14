import { spawn } from "node:child_process";
import { lstat, mkdtemp, readFile, readlink, realpath, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { git, hooksDirOf } from "../git/git.ts";
import { worktreeProtectedPaths } from "../story/worktree-git.ts";
import { readLoopConfig } from "../story/config.ts";
import { hostFolder } from "../story/host-tests.ts";
import { proofEnv, sandboxPath } from "../engine/env.ts";
import { hasSandboxExec, readablePaths } from "../engine/sandbox-paths.ts";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import { commandSandbox, commandTempRoot } from "../story/sandbox.ts";

export interface CommandResult {
  readonly code: number;
  readonly output: string;
  readonly timedOut?: boolean;
}

const EXIT_GRACE_MS = 200;

/** Runs `command` with `args` in `cwd`, without a shell; `env` is the process's own when not given. */
export function spawnCommand(command: string, args: readonly string[], cwd: string, env?: Readonly<Record<string, string>>, timeoutMs?: number): Promise<CommandResult> {
  return new Promise((resolve) => {
    const child = spawn(command, args, { cwd, stdio: ["ignore", "pipe", "pipe"], detached: timeoutMs !== undefined, ...(env === undefined ? {} : { env }) });
    let timedOut = false;
    const timer = timeoutMs === undefined ? undefined : setTimeout(() => {
      timedOut = true;
      try {
        if (child.pid !== undefined) process.kill(-child.pid, "SIGKILL");
      } catch {
        // The group has exited since the timer fired.
      }
    }, timeoutMs);
    let output = "";
    let settled = false;
    const finish = (code: number): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.stdout.destroy();
      child.stderr.destroy();
      resolve({ code, output, ...(timeoutMs === undefined ? {} : { timedOut }) });
    };
    child.stdout.on("data", (chunk: Buffer) => (output += chunk.toString()));
    child.stderr.on("data", (chunk: Buffer) => (output += chunk.toString()));
    child.on("error", (error) => {
      clearTimeout(timer);
      if (settled) return;
      settled = true;
      resolve({ code: 127, output: output + error.message });
    });
    // With a timeout, a child left in another process group may hold the pipes open: the command is over when its process exits, after a short grace to read the output.
    child.on("exit", (code) => {
      if (timeoutMs === undefined) return;
      clearTimeout(timer);
      setTimeout(() => {
        finish(code ?? 1);
      }, EXIT_GRACE_MS);
    });
    child.on("close", (code) => {
      finish(code ?? 1);
    });
  });
}

const SANDBOX_EXEC = "/usr/bin/sandbox-exec";
const REFUSED = 126;
const NOT_APPLIED = 71;
const NOT_APPLIED_TEXT = "sandbox_apply: Operation not permitted";
/** A profile that restricts something, as the commands' own does: inside another sandbox only a restricting profile fails to apply, a bare `allow default` does not. */
const PROBE_PROFILE = '(version 1)(allow default)(deny file-write* (literal "/private/var/empty/fx-sandbox-probe"))';

/** How commands run in this process: with the profile, as they are inside an outer sandbox, or not at all. */
type Mode = { readonly kind: "profile" } | { readonly kind: "inherit" } | { readonly kind: "refused"; readonly problems: readonly Problem[] };

const unavailable = (message: string): Mode => ({ kind: "refused", problems: [problem("ENGINE_SANDBOX_UNAVAILABLE", message, 1)] });

async function detectMode(): Promise<Mode> {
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

/** The main checkout of a worktree: the parent folder of its git common directory, or the worktree itself when git cannot tell. */
async function mainCheckout(worktree: string): Promise<string> {
  const result = await git(["rev-parse", "--path-format=absolute", "--git-common-dir"], worktree).catch(() => undefined);
  const printed = result?.code === 0 ? result.stdout.trim() : "";
  return printed === "" ? worktree : dirname(await real(printed));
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

/**
 * Where Vite and Vitest write their temporary config files and API token when the worktree's `node_modules` is one link to a dependency folder
 * (a worktree made by `linkDependencies` has its own folder, inside the worktree). Only a link target inside one of the `allowed` folders gets them:
 * a link to any other folder (the home folder, say) gives a command no folder there.
 */
async function linkedToolCaches(worktree: string, allowed: readonly string[]): Promise<string[]> {
  const modules = join(worktree, "node_modules");
  const linked = await lstat(modules).then((info) => info.isSymbolicLink(), () => false);
  const target = linked ? await real(modules) : "";
  const inside = allowed.some((folder) => target === folder || target.startsWith(`${folder}/`));
  return linked && inside ? [".vite-temp", ".vitest"].map((folder) => join(target, folder)) : [];
}

/** A folder for a command's reports or temporary files, under the temporary root commands may write to. */
export async function makeCommandTempDir(prefix: string): Promise<string> {
  return real(await mkdtemp(join(commandTempRoot(await real(tmpdir())), prefix)));
}

/**
 * Runs a command line split on spaces, without a shell, under the Seatbelt profile of `commandSandbox`: it reads the
 * worktree, the dependencies of `root` and the tools, and writes the worktree, its own temporary folder and `scratch`; `readable`, `writable` and `env` add paths and variables.
 * Inside a sandbox already, it runs as is when that sandbox hides the home folder, and not at all otherwise.
 */
export async function runSandboxed(line: string, extraArgs: readonly string[], worktree: string, options: { readonly root?: string; readonly timeoutMs?: number; readonly scratch?: string; readonly readable?: readonly string[]; readonly writable?: readonly string[]; readonly env?: Readonly<Record<string, string>> }): Promise<CommandResult> {
  const [command = "", ...args] = line.split(/\s+/).filter((part) => part !== "");
  const refuse = (problems: readonly Problem[]): CommandResult => ({ code: REFUSED, output: problems.map((item) => `${item.code}: ${item.message}`).join("\n") });
  const current = await processMode();
  if (current.kind === "refused") return refuse(current.problems);
  if (current.kind === "inherit") return spawnCommand(command, [...args, ...extraArgs], worktree, { ...proofEnv(process.env), ...options.env }, options.timeoutMs);
  // A worktree that does not exist starts no process: the spawn fails with code 127.
  if (!(await lstat(worktree).then(() => true, () => false))) return spawnCommand(command, [...args, ...extraArgs], worktree, undefined, options.timeoutMs);
  const root = options.root ?? (await mainCheckout(worktree));
  const extraWritable = await Promise.all((options.writable ?? []).map(real));
  const readable = [...new Set((await Promise.all([...(await readablePaths(root, process.env["PATH"] ?? "")), ...(options.readable ?? [])].map(linkChain))).flat())];
  const home = await real(homedir());
  const tempDir = await makeCommandTempDir("fx-cmd-");
  try {
    const realWorktree = await real(worktree);
    const projectText = await readFile(join(root, ".factory", "project.yaml"), "utf8").catch(() => "");
    const hosts = Object.values(readLoopConfig(projectText).components).map((component) => join(realWorktree, hostFolder(component.path)));
    const protectedPaths = [join(realWorktree, ".git"), ...hosts, ...worktreeProtectedPaths({ root: await real(root), worktree: realWorktree, hooksDir: await hooksDirOf(await real(root)) })];
    const roots = await Promise.all([worktree, tempDir, ...(options.scratch === undefined ? [] : [options.scratch])].map(real));
    const dependencies = readable.filter((path) => basename(path) === "node_modules");
    const writable = [...roots, ...extraWritable, ...(await linkedToolCaches(worktree, [...roots, ...dependencies]))];
    const env = { ...process.env, PATH: sandboxPath(process.env["PATH"] ?? "", home, readable) };
    const sandbox = commandSandbox({
      platform: process.platform,
      sandboxExec: hasSandboxExec(),
      home,
      uid: process.getuid?.() ?? 0,
      readablePaths: readable,
      writablePaths: writable,
      protectedPaths,
      argv: [command, ...args, ...extraArgs],
      env,
      tempDir,
    });
    if ("problems" in sandbox) return refuse(sandbox.problems);
    const [program = SANDBOX_EXEC, ...rest] = sandbox.argv;
    return await spawnCommand(program, rest, worktree, { ...sandbox.env, ...options.env }, options.timeoutMs);
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}
