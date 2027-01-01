import { randomBytes } from "node:crypto";
import { chmod, lstat, mkdir, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { availableParallelism, homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { maskSecrets, type SecretRules } from "../check/secrets.ts";
import { parseRunOutput } from "../measure/claude-code-output.ts";
import { checkCostCaps } from "../measure/caps.ts";
import { feedEvent, splitLines, withPartialUsage, type LiveState } from "../measure/context-live.ts";
import { expiredRawFiles, nextRunId, rawDirProblems, RAW_DIR, type PathKind } from "../measure/record.ts";
import { withShownTexts } from "../measure/shown-texts.ts";
import { runAlerts } from "../measure/thresholds.ts";
import { loadSecretRules } from "../state/secret-rules.ts";
import { appendStep, readSteps } from "../state/steps.ts";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import { readCostCaps, readSchedulerConfig } from "../story/config.ts";
import { bandOf, type ContextConfig } from "../story/context-config.ts";
import { contextDecision, type ContextAlert } from "../story/context-handoff.ts";
import { readRunRecords, recordRun } from "../state/runs.ts";
import type { AgentInput, AgentResult, ContextStop } from "./engine.ts";
import { withTestWorkers } from "../story/test-workers.ts";
import { readLoopConfig } from "../story/config.ts";
import { hooksDirOf, worktreeFolderProblem } from "../git/git.ts";
import { worktreeProtectedPaths } from "../story/worktree-git.ts";
import { hostFolder } from "../story/host-tests.ts";
import { stopHookCommand } from "../story/red-check.ts";
import { pathProblems, sandboxProblems } from "../story/sandbox.ts";
import { limitedOutput, limitReason } from "../story/run-limits.ts";
import { maskPrompt } from "../story/prompt-mask.ts";
import { runName, type LiveRun } from "../story/live-run.ts";
import { readRunnerSettings, type RunnerSettings } from "../story/runner-settings.ts";
import { buildInvocation } from "./invocation.ts";
import { processFacts } from "./live-files.ts";
import { execute } from "./process.ts";
import { startEngine } from "./start.ts";
import { agentPathOf, agentSandboxInput, hiddenPaths, makeTempDir, readablePaths, removeTempDir, withRealPaths } from "./sandbox-paths.ts";

export { endProcessGroup } from "./process.ts";

type Json = Readonly<Record<string, unknown>>;

const VERSION_TIME_MS = 30_000;
/** The folder of the kernel's files in a container: the agent's commands see nothing of it. */
const CONTAINER_KERNEL_FOLDER = "/run/factory";

/** `then`: what the kernel did all the same. */
function leftProcess(then: string): Problem {
  return problem("AGENT_PROCESS_LEFT", `a process of the agent is still running after its run; ${then}`, 1);
}

const RUN_LEFT = "the run is recorded, the files it wrote are not read";

/** What a caller may hook into a run. */
export interface RunHooks {
  /** Called once, after every check and right before the child is spawned. */
  readonly onStart?: () => void | Promise<void>;
}

export async function pinnedVersion(): Promise<string> {
  const manifest = JSON.parse(await readFile(new URL("../../package.json", import.meta.url), "utf8")) as { fx?: { claudeCodeVersion?: string } };
  return manifest.fx?.claudeCodeVersion ?? "";
}

const checked = new Set<string>();

async function checkVersion(bin: string, cwd: string, limits: RunnerSettings): Promise<Problem[]> {
  if (checked.has(bin)) return [];
  const pinned = await pinnedVersion();
  const timeMs = Math.min(VERSION_TIME_MS, limits.timeMs);
  const result = await execute({ command: bin, args: ["--version"], cwd, stdin: "", env: process.env, detached: false, reap: false, limits: { timeMs, outputBytes: limits.outputBytes } });
  if (result.limit === "RUN_TIME_LIMIT") {
    const timeout = problem("ENGINE_VERSION_TIMEOUT", `${bin} --version did not answer within ${String(timeMs / 1000)} seconds`, 1);
    return result.left ? [timeout, leftProcess("nothing was read")] : [timeout];
  }
  const installed = /^\s*(\S+)/.exec(result.stdout)?.[1] ?? "none";
  if (result.limit !== null || result.code !== 0 || installed !== pinned) {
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
class ContextWatch {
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
  const prompt = maskPrompt(input.prompt, rules);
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

/** Writes the raw output of a run to a file of its own: the run takes the next ID while its file is there. */
async function writeRawOutput(root: string, at: string, last: string | undefined, stdout: string): Promise<{ readonly runId: string; readonly rawLost: readonly Problem[] }> {
  // the agent may have removed or replaced the folder during its run
  const rawLost = await closeRawDir(root);
  let runId = nextRunId(at, last);
  while (rawLost.length === 0) {
    try {
      await writeFile(join(root, `${RAW_DIR}${runId}.jsonl`), stdout, { flag: "wx" });
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      runId = nextRunId(at, runId);
    }
  }
  return { runId, rawLost };
}

/** What the live file says of this run. */
async function liveRunOf(input: AgentInput, runner: LiveRun["runner"], timeMs: number): Promise<LiveRun> {
  const at = new Date().toISOString();
  const name = runName({ checkout: await realpath(input.root), at, random: randomBytes(4).toString("hex") });
  const facts = await processFacts();
  return { format: 1, name, target: input.target, step: input.step, agent: input.agent, runner, started_at: at, time_limit_ms: timeMs, pid: process.pid, process_start: facts(process.pid).start };
}

/** Runs one agent once through headless Claude Code, saves its raw output and records the run; not in a worktree whose folder is no longer a real folder. */
export async function runAgentOnce(input: AgentInput, hooks: RunHooks = {}): Promise<AgentResult> {
  const moved = input.workdir === input.root ? undefined : await worktreeFolderProblem(input.workdir);
  if (moved !== undefined) return { ok: false, problems: [moved] };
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
  // the main checkout's file alone: the worktree's is the agent's to change
  const projectText = await readFile(join(input.root, ".factory", "project.yaml"), "utf8").catch(() => null);
  if (projectText === null) return { ok: false, problems: [problem("PROJECT_UNREADABLE", ".factory/project.yaml of the main checkout is absent or cannot be read", 1)] };
  const caps = readCostCaps(projectText);
  const unparsed = caps.problems.filter((item) => item.code === "PROJECT_INVALID");
  if (unparsed.length > 0) return { ok: false, problems: unparsed };
  const runner = readRunnerSettings(projectText);
  if (runner.problems.length > 0) return { ok: false, problems: runner.problems };
  const bin = process.env["FX_CLAUDE_BIN"] ?? "claude";
  const version = await checkVersion(bin, input.workdir, runner.settings);
  if (version.length > 0) return { ok: false, problems: version };
  const capped = checkCostCaps(await readRunRecords(input.root), input.target, caps, await readSteps(input.root), input.step).problem;
  if (capped !== null) return { ok: false, problems: [capped] };
  const worktreeRun = input.workdir !== input.root;
  const hosts = worktreeRun ? Object.values(readLoopConfig(projectText).components).map((component) => hostFolder(component.path)) : [];
  const hooksDir = worktreeRun ? await hooksDirOf(input.root) : "/dev/null";
  const extra = worktreeRun ? worktreeProtectedPaths({ root: input.root, worktree: input.workdir, hooksDir }) : [];
  const extraReadOnly = extra.map((path) => (path.endsWith("/.gitmodules") ? ".gitmodules" : `${path.slice(input.workdir.length + 1)}/**`));
  const kind = runner.settings.runners[input.agent] ?? "direct";
  // no Stop hook in a container: the main checkout it would call is absent there
  const stopCheck = kind === "container" ? undefined : input.stopCheck;
  const stopHook = stopCheck === undefined ? undefined : stopHookCommand({ node: process.execPath, main: fileURLToPath(new URL("../cli/main.ts", import.meta.url)), target: stopCheck.target, root: input.root });
  if (stopCheck !== undefined && stopHook === undefined) return { ok: false, problems: [problem("AGENT_STOP_CHECK_TARGET", `${stopCheck.target} is not a story target; no stop hook`, 1)] };
  const secrets = await loadSecretRules(input.root);
  if ("problems" in secrets) return { ok: false, problems: secrets.problems };
  const rawProblems = await prepareRawDir(input.root);
  if (rawProblems.length > 0) return { ok: false, problems: rawProblems };
  const masked = await maskedInput(input, secrets.rules, readLoopConfig(projectText).level);
  const protectedPaths = worktreeRun ? [join(input.workdir, ".git"), ...hosts.map((host) => join(input.workdir, host)), ...extra] : [];
  const invocation = buildInvocation({ ...masked, stopHook, readOnlyPaths: worktreeRun ? [...input.readOnlyPaths, ".git", ...hosts.map((host) => `${host}/**`), ...extraReadOnly] : input.readOnlyPaths, protectedPaths, bin, readablePaths: readable, hiddenPaths: kind === "container" ? [CONTAINER_KERNEL_FOLDER] : hidden, tempDir, env: withTestWorkers(process.env, readSchedulerConfig(projectText).maxParallel, availableParallelism()), platform: process.platform, ...(process.getuid === undefined ? {} : { uid: process.getuid() }) });
  const live = input.context === undefined ? null : new ContextWatch(input.context, input.restarts ?? 0);
  const lines: string[] = [];
  const onLine = (line: string): boolean => {
    lines.push(line);
    return live?.onLine(line) ?? false;
  };
  const started = await startEngine(kind, {
    run: await liveRunOf(input, kind, runner.settings.timeMs),
    root: input.root,
    workdir: input.workdir,
    invocation,
    readablePaths: readable,
    protectedPaths,
    settings: runner.settings,
    detached: input.context?.mode === "enforce",
    reap: input.reapProcesses === true,
    onLine,
    ...(input.onSpawn === undefined ? {} : { onSpawn: input.onSpawn }),
    ready: async () => {
      await hooks.onStart?.();
    },
    mask: (text) => maskSecrets(text, secrets.rules).text,
  });
  if (!started.ok) return { ok: false, problems: started.problems };
  const { end: result, cleanup = [] } = started;
  const limit = result.limit === null ? null : limitReason(result.limit, runner.settings);
  const at = new Date().toISOString();
  const history = await readRunRecords(input.root);
  const { runId, rawLost } = await writeRawOutput(input.root, at, history.at(-1)?.run_id, result.stdout);
  const rawRef = `${RAW_DIR}${runId}.jsonl`;
  const stop = live?.stop ?? null;
  const parsed = parseRunOutput(stop === null ? result.stdout : withoutResult(result.stdout));
  const watched = stop === null || live === null ? parsed : { ...withPartialUsage(parsed, live.events), status: "incomplete" as const, costReported: null };
  const output = withShownTexts(limit === null ? watched : limitedOutput(lines, limit), secrets.rules);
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
  // returned only now: a run that left a process, or whose output is lost, still counts in the cost caps
  const failed = [...(result.left ? [leftProcess(RUN_LEFT)] : []), ...rawLost, ...cleanup];
  if (limit !== null) return { ok: false, problems: [problem(limit.code, limit.message, 1), ...failed] };
  if (failed.length > 0) return { ok: false, problems: failed };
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
