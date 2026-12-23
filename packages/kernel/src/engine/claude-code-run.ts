import { spawn } from "node:child_process";
import { chmod, lstat, mkdir, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { maskSecrets, type SecretRules } from "../check/secrets.ts";
import { parseRunOutput } from "../measure/claude-code-output.ts";
import { checkCostCaps } from "../measure/caps.ts";
import { feedEvent, graceMs, splitLines, withPartialUsage, type LiveState } from "../measure/context-live.ts";
import { expiredRawFiles, nextRunId, rawDirProblems, RAW_DIR, type PathKind } from "../measure/record.ts";
import { runAlerts } from "../measure/thresholds.ts";
import { loadSecretRules } from "../state/secret-rules.ts";
import { appendStep, readSteps } from "../state/steps.ts";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import { readCostCaps } from "../story/config.ts";
import { bandOf, type ContextConfig } from "../story/context-config.ts";
import { contextDecision, type ContextAlert } from "../story/context-handoff.ts";
import { readRunRecords, recordRun } from "../state/runs.ts";
import type { AgentInput, AgentResult, ContextStop } from "./engine.ts";
import { readLoopConfig } from "../story/config.ts";
import { hooksDirOf } from "../git/git.ts";
import { worktreeProtectedPaths } from "../story/worktree-git.ts";
import { hostFolder } from "../story/host-tests.ts";
import { stopHookCommand } from "../story/red-check.ts";
import { pathProblems, sandboxProblems } from "../story/sandbox.ts";
import { buildInvocation } from "./invocation.ts";
import { agentPathOf, agentSandboxInput, hiddenPaths, makeTempDir, readablePaths, removeTempDir, withRealPaths } from "./sandbox-paths.ts";

type Json = Readonly<Record<string, unknown>>;

/** What a caller may hook into a run. */
export interface RunHooks {
  /** Called once, after every check and right before the child is spawned. */
  readonly onStart?: () => void | Promise<void>;
}

interface Spawned {
  readonly left?: boolean;
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

/** Watches the lines of a run; `onLine` returns true when the run must be ended. */
interface Watch {
  readonly detached: boolean;
  readonly onLine: (line: string) => boolean;
}

const POLL_MS = 50;

/** Sends SIGKILL to the process group, then polls until no process is left; false when some remain after `waitMs` (REQ-028/S-7). */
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

function signalGroup(pid: number | undefined, signal: NodeJS.Signals): void {
  if (pid === undefined) return;
  try {
    process.kill(-pid, signal);
  } catch {
    // The group is already gone.
  }
}

function execute(command: string, args: readonly string[], cwd: string, stdin: string, env: Readonly<Record<string, string | undefined>>, watch?: Watch, reap = false): Promise<Spawned> {
  return new Promise((resolve) => {
    const child = spawn(command, [...args], { cwd, env, stdio: ["pipe", "pipe", "pipe"], detached: watch?.detached === true || reap });
    let reaped: Promise<boolean> = Promise.resolve(true);
    let stdout = "";
    let stderr = "";
    let rest = "";
    let stopped = false;
    let killTimer: NodeJS.Timeout | undefined;
    const stop = (): void => {
      stopped = true;
      signalGroup(child.pid, "SIGTERM");
      killTimer = setTimeout(() => {
        signalGroup(child.pid, "SIGKILL");
      }, graceMs(process.env["FX_CONTEXT_KILL_GRACE_MS"]));
    };
    const read = (line: string): void => {
      if (watch?.onLine(line) === true && !stopped) stop();
    };
    child.stdout.on("data", (chunk: Buffer) => {
      const text = chunk.toString();
      stdout += text;
      if (watch === undefined) return;
      const cut = splitLines(rest, text);
      rest = cut.rest;
      cut.lines.forEach(read);
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    child.on("error", (error) => {
      resolve({ code: 127, stdout, stderr: stderr + error.message });
    });
    child.on("exit", () => {
      if (stopped) signalGroup(child.pid, "SIGKILL");
      if (reap) reaped = endProcessGroup(child.pid ?? 0);
    });
    child.on("close", (code) => {
      clearTimeout(killTimer);
      if (watch !== undefined) splitLines(rest, "\n").lines.forEach((line) => void watch.onLine(line));
      void reaped.then((gone) => {
        resolve({ code: code ?? 1, stdout, stderr, left: !gone });
      });
    });
    // an agent that exits before reading its prompt closes the pipe: the exit code tells the story
    child.stdin.on("error", () => undefined);
    child.stdin.end(stdin);
  });
}

export async function pinnedVersion(): Promise<string> {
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

/** The output without its `result` events: one written after a stop signal says nothing of the run as it was ended. */
function withoutResult(stdout: string): string {
  const isResult = (line: string): boolean => {
    try {
      return (JSON.parse(line) as Json | null)?.["type"] === "result";
    } catch {
      return false;
    }
  };
  return splitLines("", `${stdout}\n`).lines.filter((line) => !isResult(line)).join("\n");
}

/** The events of a run as they are read, and what the context asks of the engine (REQ-035/S-4). */
class LiveRun {
  readonly events: Json[] = [];
  readonly given: string[] = [];
  stop: ContextStop | null = null;
  readonly spots: Partial<Record<ContextAlert, { turn: number; size: number }>> = {};
  private state: LiveState = { turn: 0, size: 0, pending: [], safePoint: false };

  private readonly config: ContextConfig;
  private readonly restarts: number;

  constructor(config: ContextConfig, restarts: number) {
    this.config = config;
    this.restarts = restarts;
  }

  /** Reads one line; true when the run must be ended now. */
  onLine = (line: string): boolean => {
    let event: unknown;
    try {
      event = JSON.parse(line);
    } catch {
      return false;
    }
    if (typeof event !== "object" || event === null || Array.isArray(event)) return false;
    const json = event as Json;
    this.events.push(json);
    if (this.stop !== null) return false;
    this.state = feedEvent(this.state, json);
    const band = bandOf(this.state.size, this.config);
    const decision = contextDecision({ mode: this.config.mode, band, safePoint: this.state.safePoint, restarts: this.restarts, maxRestarts: this.config.max_restarts, given: this.given });
    if (decision.alert !== undefined) {
      this.given.push(decision.alert);
      this.spots[decision.alert] = { turn: this.state.turn, size: this.state.size };
    }
    if (decision.action === "note") this.given.push("note");
    if (decision.action !== "stop") return false;
    this.stop = { turn: this.state.turn, size: this.state.size, band, final: decision.final === true };
    return true;
  };

  alerts(): ContextAlert[] {
    return this.given.filter((kind): kind is ContextAlert => kind !== "note");
  }
}

/** The input with its texts masked, after one `alert` step per distinct secret they held. */
async function maskedInput(input: AgentInput, rules: SecretRules, level: string): Promise<AgentInput> {
  const prompt = maskSecrets(input.prompt, rules);
  const playbook = maskSecrets(input.playbook, rules);
  for (const [name, { findings }] of [["prompt", prompt], ["playbook", playbook]] as const) {
    // The record is committed: it says where the secret is, and holds no fingerprint of it.
    const seen = new Set<string>();
    for (const { detector, fingerprint, line } of findings) {
      if (seen.has(`${detector} ${fingerprint}`)) continue;
      seen.add(`${detector} ${fingerprint}`);
      const detail = `${name}: ${detector}, line ${String(line)}`;
      await appendStep(input.root, { at: new Date().toISOString(), level, target: input.target, step: "alert", alert: "secret_in_prompt", agent: input.agent, run_step: input.step, detail });
    }
  }
  return { ...input, prompt: prompt.text, playbook: playbook.text };
}

async function pathKind(path: string): Promise<PathKind> {
  try {
    const found = await lstat(path);
    if (found.isSymbolicLink()) return "link";
    return found.isDirectory() ? "folder" : "other";
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT" ? "missing" : "other";
  }
}

/** Makes the raw folder, when missing, and closes it to other users; a refusal touches nothing. */
async function closeRawDir(root: string): Promise<Problem[]> {
  const raw = join(root, ".factory", "state", "raw");
  const problems = rawDirProblems(await pathKind(join(root, ".factory", "state")), await pathKind(raw));
  if (problems.length > 0) return problems;
  await mkdir(raw, { recursive: true });
  await chmod(raw, 0o700);
  return [];
}

async function prepareRawDir(root: string): Promise<Problem[]> {
  const problems = await closeRawDir(root);
  if (problems.length > 0) return problems;
  const raw = join(root, RAW_DIR);
  const files = (await readdir(raw, { withFileTypes: true })).filter((entry) => entry.isFile()).map((entry) => entry.name);
  for (const name of expiredRawFiles(files, new Date().toISOString())) await rm(join(raw, name), { force: true });
  return [];
}

/** Runs one agent once through headless Claude Code, saves its raw output and records the run. */
export async function runAgentOnce(input: AgentInput, hooks: RunHooks = {}): Promise<AgentResult> {
  const readable = await readablePaths(input.root, process.env["PATH"] ?? "");
  const unavailable = sandboxProblems(await agentSandboxInput(agentPathOf(process.env, readable)), "agent");
  if (unavailable.length > 0) return { ok: false, problems: unavailable };
  const home = await realpath(homedir()).catch(() => homedir());
  const unsafe = pathProblems({ home, paths: await withRealPaths([input.workdir, ...readable]) });
  if (unsafe.length > 0) return { ok: false, problems: unsafe };
  const tempDir = await makeTempDir();
  try {
    return await runSandboxed(input, hooks, readable, tempDir, await hiddenPaths());
  } finally {
    await removeTempDir(tempDir);
  }
}

async function runSandboxed(input: AgentInput, hooks: RunHooks, readable: readonly string[], tempDir: string, hidden: readonly string[]): Promise<AgentResult> {
  const projectText = await readFile(join(input.root, ".factory", "project.yaml"), "utf8").catch(() => "");
  const caps = readCostCaps(projectText);
  const unparsed = caps.problems.filter((item) => item.code === "PROJECT_INVALID");
  if (unparsed.length > 0) return { ok: false, problems: unparsed };
  const bin = process.env["FX_CLAUDE_BIN"] ?? "claude";
  const version = await checkVersion(bin, input.workdir);
  if (version.length > 0) return { ok: false, problems: version };
  const capped = checkCostCaps(await readRunRecords(input.root), input.target, caps, await readSteps(input.root)).problem;
  if (capped !== null) return { ok: false, problems: [capped] };
  const worktreeRun = input.workdir !== input.root;
  const hosts = worktreeRun ? Object.values(readLoopConfig(projectText).components).map((component) => hostFolder(component.path)) : [];
  const hooksDir = worktreeRun ? await hooksDirOf(input.root) : "/dev/null";
  const extra = worktreeRun ? worktreeProtectedPaths({ root: input.root, worktree: input.workdir, hooksDir }) : [];
  const extraReadOnly = extra.map((path) => (path.endsWith("/.gitmodules") ? ".gitmodules" : `${path.slice(input.workdir.length + 1)}/**`));
  const stopHook = input.stopCheck === undefined ? undefined : stopHookCommand({ node: process.execPath, main: fileURLToPath(new URL("../cli/main.ts", import.meta.url)), target: input.stopCheck.target, root: input.root });
  if (input.stopCheck !== undefined && stopHook === undefined) return { ok: false, problems: [problem("AGENT_STOP_CHECK_TARGET", `${input.stopCheck.target} is not a story target; no stop hook`, 1)] };
  const secrets = await loadSecretRules(input.root);
  if ("problems" in secrets) return { ok: false, problems: secrets.problems };
  const rawProblems = await prepareRawDir(input.root);
  if (rawProblems.length > 0) return { ok: false, problems: rawProblems };
  const masked = await maskedInput(input, secrets.rules, readLoopConfig(projectText).level);
  const invocation = buildInvocation({ ...masked, stopHook, readOnlyPaths: worktreeRun ? [...input.readOnlyPaths, ".git", ...hosts.map((host) => `${host}/**`), ...extraReadOnly] : input.readOnlyPaths, protectedPaths: worktreeRun ? [join(input.workdir, ".git"), ...hosts.map((host) => join(input.workdir, host)), ...extra] : [], bin, readablePaths: readable, hiddenPaths: hidden, tempDir, env: process.env, platform: process.platform, ...(process.getuid === undefined ? {} : { uid: process.getuid() }) });
  const live = input.context === undefined ? null : new LiveRun(input.context, input.restarts ?? 0);
  const watch = live === null || input.context === undefined ? undefined : { detached: input.context.mode === "enforce", onLine: live.onLine };
  await hooks.onStart?.();
  const result = await execute(invocation.command, invocation.args, invocation.cwd, invocation.stdin, invocation.env, watch, input.reapProcesses === true);
  if (result.left === true) return { ok: false, problems: [problem("AGENT_PROCESS_LEFT", "a process of the agent is still running after its run; nothing was read", 1)] };
  const at = new Date().toISOString();
  const history = await readRunRecords(input.root);
  const runId = nextRunId(at, history.at(-1)?.run_id);
  const rawRef = `${RAW_DIR}${runId}.jsonl`;
  // the agent may have removed or replaced the folder during its run
  const rawLost = await closeRawDir(input.root);
  if (rawLost.length === 0) await writeFile(join(input.root, rawRef), result.stdout);
  const stop = live?.stop ?? null;
  const parsed = parseRunOutput(stop === null ? result.stdout : withoutResult(result.stdout));
  const output = stop === null || live === null ? parsed : { ...withPartialUsage(parsed, live.events), status: "incomplete" as const, costReported: null };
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
    ...(stop === null ? {} : { stopped: true }),
  });
  if (recorded.problems.length > 0 || recorded.record === undefined) return { ok: false, problems: recorded.problems };
  const run = recorded.record;
  for (const alert of runAlerts({ history, run, steps: await readSteps(input.root) })) {
    await appendStep(input.root, { at: run.at, level: run.level, target: run.target, step: "alert", run_id: run.run_id, run_step: run.step, ...alert });
  }
  // returned only now: a run whose output is lost still counts in the cost caps
  if (rawLost.length > 0) return { ok: false, problems: rawLost };
  return {
    ok: true,
    runId,
    exitCode: result.code,
    status: output.status,
    output,
    ...(live === null ? {} : { alerts: live.alerts(), alertSpots: live.spots }),
    ...(stop === null ? {} : { stoppedFor: "context" as const, stop }),
  };
}
