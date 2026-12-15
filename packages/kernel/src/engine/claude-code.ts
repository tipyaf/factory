import { spawn } from "node:child_process";
import { mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, posix } from "node:path";
import { parseRunOutput } from "../measure/claude-code-output.ts";
import { checkCostCaps } from "../measure/caps.ts";
import { nextRunId, RAW_DIR } from "../measure/record.ts";
import { runAlerts } from "../measure/thresholds.ts";
import { appendStep, readSteps } from "../state/steps.ts";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import { readCostCaps, type CacheTtl } from "../story/config.ts";
import { readRunRecords, recordRun } from "../state/runs.ts";
import type { AgentInput, AgentResult, Engine } from "./engine.ts";
import { agentEnv, sandboxPath } from "./env.ts";
import { readLoopConfig } from "../story/config.ts";
import { hooksDirOf } from "../git/git.ts";
import { worktreeProtectedPaths } from "../story/worktree-git.ts";
import { hostFolder } from "../story/host-tests.ts";
import { pathProblems, sandboxProblems, sandboxSettings } from "../story/sandbox.ts";
import { hasSandboxExec, hiddenPaths, makeTempDir, readablePaths, removeTempDir, withRealPaths } from "./sandbox-paths.ts";

export interface InvocationInput {
  readonly bin: string;
  readonly playbook: string;
  readonly prompt: string;
  readonly workdir: string;
  readonly root: string;
  readonly hiddenPaths: readonly string[];
  readonly writablePaths: readonly string[];
  readonly readOnlyPaths: readonly string[];
  readonly readablePaths: readonly string[];
  readonly tempDir: string;
  readonly protectedPaths?: readonly string[] | undefined;
  readonly model?: string | undefined;
  readonly effort?: string | undefined;
  readonly cacheTtl?: CacheTtl | undefined;
  readonly env?: Readonly<Record<string, string | undefined>> | undefined;
}

export interface Invocation {
  readonly command: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly stdin: string;
  readonly env: Readonly<Record<string, string | undefined>>;
}

const CACHE_TTL_VARIABLES: Readonly<Record<CacheTtl, string>> = { "5m": "FORCE_PROMPT_CACHING_5M", "1h": "ENABLE_PROMPT_CACHING_1H" };

/**
 * Rules on paths under `workdir`, written as absolute paths (`//<workdir>/<path>`). Claude Code resolves a relative
 * rule against the session's current directory, which a `cd` in the agent's Bash moves: the agent would then lose
 * its writable paths and escape its read-only ones.
 */
function fileRules(workdir: string, paths: readonly string[]): string[] {
  return paths.flatMap((path) => {
    const absolute = `/${posix.join(workdir, path)}`;
    return [`Edit(${absolute})`, `Write(${absolute})`];
  });
}

/**
 * The headless Claude Code call for one agent run. With the `dontAsk` mode, a tool call no rule
 * allows is refused, so edits are possible only on `writablePaths`, and never on `readOnlyPaths`, both relative to
 * `workdir`. Pure.
 */
export function buildInvocation(input: InvocationInput): Invocation {
  const settings = {
    sandbox: sandboxSettings({ workdir: input.workdir, root: input.root, hiddenPaths: input.hiddenPaths, readablePaths: input.readablePaths, protectedPaths: input.protectedPaths }),
    permissions: {
      defaultMode: "dontAsk",
      allow: ["Bash", `Read(/${posix.join(input.workdir, "**")})`, ...fileRules(input.workdir, input.writablePaths)],
      deny: ["Bash(gh *)", "Bash(security *)", ...fileRules(input.workdir, input.readOnlyPaths)],
    },
  };
  const env = agentEnv(input.env);
  if (env["PATH"] !== undefined) env["PATH"] = sandboxPath(env["PATH"], env["HOME"], input.readablePaths);
  return {
    command: input.bin,
    args: [
      "-p",
      "--output-format",
      "stream-json",
      "--verbose",
      "--permission-mode",
      "dontAsk",
      "--settings",
      JSON.stringify(settings),
      "--append-system-prompt",
      input.playbook,
      "--strict-mcp-config",
      "--setting-sources",
      "",
      "--tools=Bash,Read,Write,Edit",
      ...(input.model === undefined ? [] : ["--model", input.model]),
      ...(input.effort === undefined ? [] : ["--effort", input.effort]),
    ],
    cwd: input.workdir,
    stdin: input.prompt,
    env: {
      ...env,
      GIT_CONFIG_GLOBAL: "/dev/null",
      XDG_CONFIG_HOME: input.tempDir,
      CLAUDE_CODE_TMPDIR: input.tempDir,
      ...(input.cacheTtl === undefined ? {} : { [CACHE_TTL_VARIABLES[input.cacheTtl]]: "1" }),
    },
  };
}

const POLL_MS = 50;

/** Sends SIGKILL to the process group, then polls until no process is left; false when some remain after `waitMs`. */
export async function endProcessGroup(pgid: number, options: { readonly alive?: (pgid: number) => boolean; readonly waitMs?: number } = {}): Promise<boolean> {
  const alive =
    options.alive ??
    ((group: number): boolean => {
      try {
        process.kill(-group, 0);
        return true;
      } catch {
        return false;
      }
    });
  try {
    process.kill(-pgid, "SIGKILL");
  } catch {
    // no such group: nothing left to end
  }
  const deadline = Date.now() + (options.waitMs ?? 5000);
  while (alive(pgid)) {
    if (Date.now() >= deadline) return false;
    await new Promise((done) => setTimeout(done, POLL_MS));
  }
  return true;
}

interface Spawned {
  readonly left?: boolean;
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

function execute(command: string, args: readonly string[], cwd: string, stdin: string, env: Readonly<Record<string, string | undefined>>, reap = false): Promise<Spawned> {
  return new Promise((resolve) => {
    const child = spawn(command, [...args], { cwd, env, stdio: ["pipe", "pipe", "pipe"], detached: reap });
    let reaped: Promise<boolean> = Promise.resolve(true);
    if (reap) {
      child.on("exit", () => {
        reaped = endProcessGroup(child.pid ?? 0);
      });
    }
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => (stdout += chunk.toString()));
    child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
    child.on("error", (error) => {
      resolve({ code: 127, stdout, stderr: stderr + error.message });
    });
    child.on("close", (code) => {
      void reaped.then((gone) => {
        resolve({ code: code ?? 1, stdout, stderr, left: !gone });
      });
    });
    // an agent that exits before reading its prompt closes the pipe: the exit code tells the story
    child.stdin.on("error", () => undefined);
    child.stdin.end(stdin);
  });
}

async function pinnedVersion(): Promise<string> {
  const manifest = JSON.parse(await readFile(new URL("../../package.json", import.meta.url), "utf8")) as { fx?: { claudeCodeVersion?: string } };
  return manifest.fx?.claudeCodeVersion ?? "";
}

const checked = new Set<string>();

async function checkVersion(bin: string, cwd: string): Promise<Problem[]> {
  if (checked.has(bin)) return [];
  const pinned = await pinnedVersion();
  const result = await execute(bin, ["--version"], cwd, "", process.env);
  const installed = /^\s*(\S+)/.exec(result.stdout)?.[1] ?? "none";
  if (result.code !== 0 || installed !== pinned) {
    const message = `Claude Code ${installed} is installed (${bin}); the factory is pinned to ${pinned}`;
    return [problem("ENGINE_VERSION_MISMATCH", message, 1)];
  }
  checked.add(bin);
  return [];
}

/** Runs one agent through headless Claude Code, saves its raw output and records the run. */
export async function runAgent(input: AgentInput): Promise<AgentResult> {
  const unavailable = sandboxProblems({ platform: process.platform, sandboxExec: hasSandboxExec() });
  if (unavailable.length > 0) return { ok: false, problems: unavailable };
  const readable = await readablePaths(input.root, process.env["PATH"] ?? "");
  const home = await realpath(homedir()).catch(() => homedir());
  const unsafe = pathProblems({ home, paths: await withRealPaths([input.workdir, ...readable]) });
  if (unsafe.length > 0) return { ok: false, problems: unsafe };
  const tempDir = await makeTempDir();
  try {
    return await runSandboxed(input, readable, tempDir, await hiddenPaths());
  } finally {
    await removeTempDir(tempDir);
  }
}

async function runSandboxed(input: AgentInput, readable: readonly string[], tempDir: string, hidden: readonly string[]): Promise<AgentResult> {
  const bin = process.env["FX_CLAUDE_BIN"] ?? "claude";
  const version = await checkVersion(bin, input.workdir);
  if (version.length > 0) return { ok: false, problems: version };
  const projectText = await readFile(join(input.root, ".factory", "project.yaml"), "utf8").catch(() => "");
  const capped = checkCostCaps(await readRunRecords(input.root), input.target, readCostCaps(projectText)).problem;
  if (capped !== null) return { ok: false, problems: [capped] };
  const worktreeRun = input.workdir !== input.root;
  const hosts = worktreeRun ? Object.values(readLoopConfig(projectText).components).map((component) => hostFolder(component.path)) : [];
  const hooksDir = worktreeRun ? await hooksDirOf(input.root) : "/dev/null";
  const extra = worktreeRun ? worktreeProtectedPaths({ root: input.root, worktree: input.workdir, hooksDir }) : [];
  const extraReadOnly = extra.map((path) => (path.endsWith("/.gitmodules") ? ".gitmodules" : `${path.slice(input.workdir.length + 1)}/**`));
  const invocation = buildInvocation({ ...input, readOnlyPaths: worktreeRun ? [...input.readOnlyPaths, ".git", ...hosts.map((host) => `${host}/**`), ...extraReadOnly] : input.readOnlyPaths, protectedPaths: worktreeRun ? [join(input.workdir, ".git"), ...hosts.map((host) => join(input.workdir, host)), ...extra] : [], bin, readablePaths: readable, hiddenPaths: hidden, tempDir, env: process.env });
  const result = await execute(invocation.command, invocation.args, invocation.cwd, invocation.stdin, invocation.env, input.reapProcesses === true);
  if (result.left === true) return { ok: false, problems: [problem("AGENT_PROCESS_LEFT", "a process of the agent is still running after its run; nothing was read", 1)] };
  const at = new Date().toISOString();
  const history = await readRunRecords(input.root);
  const runId = nextRunId(at, history.at(-1)?.run_id);
  const rawRef = `${RAW_DIR}${runId}.jsonl`;
  await mkdir(join(input.root, RAW_DIR), { recursive: true });
  await writeFile(join(input.root, rawRef), result.stdout);
  const output = parseRunOutput(result.stdout);
  const recorded = await recordRun({
    root: input.root,
    at,
    runId,
    target: input.target,
    step: input.step,
    agent: input.agent,
    attempt: input.attempt,
    rawRef,
    output,
    requestedModel: input.model ?? null,
    effort: input.effort ?? null,
  });
  if (recorded.problems.length > 0 || recorded.record === undefined) return { ok: false, problems: recorded.problems };
  const run = recorded.record;
  for (const alert of runAlerts({ history, run, steps: await readSteps(input.root) })) {
    await appendStep(input.root, { at: run.at, level: run.level, target: run.target, step: "alert", run_id: run.run_id, run_step: run.step, ...alert });
  }
  return { ok: true, runId, exitCode: result.code, status: output.status, output };
}

export const claudeCodeEngine: Engine = { run: runAgent };
