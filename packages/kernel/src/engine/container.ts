import { randomBytes } from "node:crypto";
import { readFile, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join, relative, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { graceMs } from "../measure/context-live.ts";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import { containerArgs, endLimit, entryProblems, loginCopy, ownEnded, placeTurn, PODMAN, readOnlyMounts, type ContainerInput } from "../story/container.ts";
import type { EgressPair } from "../story/egress.ts";
import { liveState, type LiveState } from "../story/live-run.ts";
import { awakeTime } from "../story/run-limits.ts";
import { bwrapBaseArgs } from "../story/sandbox.ts";
import { fillRunFolder, folderSize, makeRunFolder, removeRunFolder, runFolderPath } from "./container-root.ts";
import { processFacts } from "./live-files.ts";
import { execute, type ExecEnd } from "./process.ts";
import type { EngineCall, EngineResult } from "./start.ts";

const CALL_MS = 30_000;
const LIST_BYTES = 4 * 1_048_576;
/** The login must outlast the time limit by this much. */
const LOGIN_MARGIN_MS = 600_000;
const WAIT_STEP_MS = 1000;
/** The engine's way out: the relay of the entry program, and no traffic it can do without. */
const PROXY_ENV = { HTTPS_PROXY: "http://127.0.0.1:3128", HTTP_PROXY: "http://127.0.0.1:3128", CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1" };
const CLIENT_VARIABLES = ["PATH", "HOME", "LANG", "XDG_RUNTIME_DIR", "DBUS_SESSION_BUS_ADDRESS"] as const;

export type OpenEgress = (input: {
  readonly folder: string;
  readonly run: EngineCall["run"];
  readonly root: string;
  readonly allow: readonly EgressPair[];
  readonly mask: (text: string) => string;
}) => Promise<{ readonly ok: true; close(): Promise<void> } | { readonly ok: false; readonly problem: Problem }>;

export interface ContainerPorts {
  readonly podman?: string;
  readonly egress?: OpenEgress | null;
  readonly place?: { readonly settleMs: number; readonly retryMs: number; readonly maxMs: number };
  /** The parent of the run folders. */
  readonly runtimeFolder?: string;
}

export function userRuntimeFolder(): string {
  return `/run/user/${String(process.getuid?.() ?? 0)}`;
}

function clientEnv(conf: string): Record<string, string> {
  const env: Record<string, string> = { CONTAINERS_CONF: conf };
  for (const name of CLIENT_VARIABLES) {
    const value = process.env[name];
    if (value !== undefined) env[name] = value;
  }
  return env;
}

/** One call of Podman but `run`; null when it failed or passed its time limit. */
async function podmanCall(bin: string, args: readonly string[], conf = "/dev/null", timeMs = CALL_MS): Promise<string | null> {
  const limits = { timeMs, outputBytes: LIST_BYTES };
  const end = await execute({ command: bin, args, cwd: "/", stdin: "", env: clientEnv(conf), detached: false, reap: false, limits });
  return end.limit === null && end.code === 0 ? end.stdout : null;
}

export interface Listed {
  readonly name: string;
  readonly createdAt: number;
  readonly state: string;
  readonly checkout: string;
  readonly pid: number;
  readonly processStart: string | null;
}

function listed(entry: Record<string, unknown>): Listed {
  const labels = (entry["Labels"] ?? {}) as Record<string, string | undefined>;
  const created = entry["Created"];
  return {
    name: (entry["Names"] as string[])[0] ?? "",
    createdAt: typeof created === "number" ? created : Date.parse(String(created)),
    state: String(entry["State"]).toLowerCase(),
    checkout: labels["factory.checkout"] ?? "",
    pid: Number(labels["factory.pid"]),
    processStart: labels["factory.process-start"] || null,
  };
}

/** Every container of the user with this label; null when the list cannot be read. */
export async function listContainers(bin: string, label: string, conf?: string): Promise<Listed[] | null> {
  const output = await podmanCall(bin, ["ps", "--all", "--filter", `label=${label}`, "--format", "json"], conf);
  if (output === null) return null;
  try {
    return (JSON.parse(output) as Record<string, unknown>[]).map(listed);
  } catch {
    return null;
  }
}

export async function removeContainer(bin: string, name: string, conf?: string): Promise<void> {
  await podmanCall(bin, ["rm", "--force", "--ignore", name], conf);
}

/** The state of the kernel process a container names. */
export async function kernelStates(): Promise<(pid: number, start: string | null) => LiveState> {
  const facts = await processFacts();
  return (pid, start) => (Number.isSafeInteger(pid) && pid > 0 ? liveState({ process_start: start }, facts(pid)) : "unknown");
}

/** Removes the run's container; false when it is still listed, or the list cannot be read. */
async function removeOwn(bin: string, name: string, conf: string): Promise<boolean> {
  await removeContainer(bin, name, conf);
  const left = await listContainers(bin, `factory.run=${name}`, conf);
  return left !== null && !left.some((item) => item.name === name);
}

async function stopContainer(bin: string, name: string, conf: string): Promise<boolean> {
  const grace = graceMs(process.env["FX_CONTEXT_KILL_GRACE_MS"]);
  await podmanCall(bin, ["stop", "--ignore", "--time", String(Math.ceil(grace / 1000)), name], conf, grace + CALL_MS);
  const found = await listContainers(bin, `factory.run=${name}`, conf);
  return found !== null && found.every((item) => !["running", "paused", "stopping"].includes(item.state));
}

async function turnOf(bin: string, own: string | null, max: number, conf?: string): Promise<"go" | "wait" | "ended" | Problem> {
  const list = await listContainers(bin, "factory.run", conf);
  if (list === null) return problem("CONTAINER_START", "the list of containers cannot be read", 1);
  if (own !== null && ownEnded(list, own)) return "ended";
  const state = await kernelStates();
  return placeTurn(list.map((item) => ({ ...item, kernel: state(item.pid, item.processStart) })), own, max);
}

function errorCode(error: unknown): string {
  return (error as NodeJS.ErrnoException | undefined)?.code ?? "unknown error";
}

/** The problem of a run folder that `error` kept from being removed: it may still hold the login copy. */
export function folderLeft(runtime: string, name: string, error: unknown): Problem {
  return problem("CONTAINER_LEFTOVER", `the run folder ${runFolderPath(runtime, name)} cannot be removed (${errorCode(error)})`, 1);
}

function leftover(name: string): Problem {
  return problem("CONTAINER_LEFTOVER", `the container ${name} is still there after its removal, or the list cannot be read`, 1);
}

/** The path of the engine as the machine finds it; the command itself when it is not found. */
export async function programPath({ command, cwd, env }: EngineCall["invocation"]): Promise<string> {
  if (command.includes("/")) return resolve(cwd, command);
  for (const folder of (env["PATH"] ?? "").split(":").filter((item) => isAbsolute(item))) {
    const path = join(folder, command);
    const found = await stat(path).catch(() => null);
    if (found !== null && found.isFile() && (found.mode & 0o111) !== 0) return path;
  }
  return command;
}

async function existing(paths: readonly string[]): Promise<string[]> {
  const found = await Promise.all(paths.map((path) => stat(path).then(() => path, () => null)));
  return found.filter((path) => path !== null);
}

interface Attempt {
  readonly call: EngineCall;
  readonly bin: string;
  readonly egress: OpenEgress;
  readonly runtime: string;
  readonly settleMs: number;
}

type Outcome = EngineResult | { readonly ok: "wait" };

async function loginText(call: EngineCall, home: string): Promise<string | undefined> {
  const folder = call.invocation.env["CLAUDE_CONFIG_DIR"] || join(home, ".claude");
  return readFile(join(folder, ".credentials.json"), "utf8").catch(() => undefined);
}

async function containerInput({ call, runtime }: Attempt, home: string): Promise<ContainerInput> {
  const { run, settings } = call;
  const checkout = await realpath(call.root);
  const inModules = (path: string): boolean => {
    const inside = relative(checkout, path);
    return !inside.startsWith("..") && inside.split("/").includes("node_modules");
  };
  return {
    run,
    checkout,
    folder: runFolderPath(runtime, run.name),
    home,
    uid: process.getuid?.() ?? 0,
    gid: process.getgid?.() ?? 0,
    node: process.execPath,
    workdir: resolve(call.workdir),
    modules: await existing(call.readablePaths.filter(inModules)),
    protectedPaths: await existing(call.protectedPaths),
    timeMs: settings.timeMs,
    memoryBytes: settings.container.memoryBytes ?? 0,
    cpus: settings.container.cpus,
    processes: settings.container.processes,
    worktreeBytes: settings.container.worktreeBytes,
  };
}

/** Fills the run folder; returns the nonce the probe of the container has to print. */
async function fillFolder({ call }: Attempt, input: ContainerInput, login: string): Promise<string> {
  const { invocation } = call;
  const nonce = randomBytes(8).toString("hex");
  const env = Object.fromEntries(Object.entries(invocation.env).flatMap(([key, value]) => (value === undefined || key === "CLAUDE_CONFIG_DIR" ? [] : [[key, value]])));
  await fillRunFolder({
    folder: input.folder,
    mounts: [...readOnlyMounts(input), [input.workdir, input.workdir], [null, "/tmp"], [null, input.home]],
    login,
    call: {
      command: await programPath(invocation),
      args: invocation.args,
      cwd: invocation.cwd,
      env: { ...env, ...PROXY_ENV },
      promptBytes: Buffer.byteLength(invocation.stdin),
      nonce,
      probeArgs: [...bwrapBaseArgs(), "--", "/bin/echo", nonce],
    },
    user: input,
  });
  return nonce;
}

/** Runs the container once, with its run folder filled and its proxy open. */
async function runInFolder(attempt: Attempt, input: ContainerInput, nonce: string): Promise<Outcome> {
  const { call, bin } = attempt;
  const { settings, invocation, run } = call;
  const conf = join(input.folder, "containers.conf");
  const place = { waiting: false, ended: false };
  let stopped = false;
  const failures: unknown[] = [];
  const firstLine = async (line: string): Promise<Problem[]> => {
    const problems = entryProblems(line, { nonce, container: settings.container, uid: input.uid });
    if (problems.length > 0) return problems;
    await sleep(attempt.settleMs);
    const turn = await turnOf(bin, run.name, settings.container.maxRuns, conf);
    if (turn === "wait") {
      place.waiting = true;
      return [problem("CONTAINER_BUSY", "every place is taken", 1)];
    }
    if (turn === "ended") {
      place.ended = true;
      return [problem("CONTAINER_START", "the container ended before its prompt", 1)];
    }
    if (turn !== "go") return [turn];
    try {
      await call.ready();
    } catch (error) {
      failures.push(error);
      throw error;
    }
    return [];
  };
  let end: ExecEnd;
  let removed: boolean;
  try {
    end = await execute({
      command: bin,
      args: containerArgs(input),
      cwd: input.workdir,
      stdin: invocation.stdin,
      env: clientEnv(conf),
      detached: call.detached,
      reap: call.reap,
      limits: settings,
      onLine: (line) => {
        const stop = call.onLine?.(line) === true;
        stopped ||= stop;
        return stop;
      },
      firstLine,
      check: async () => ((await folderSize(input.workdir)) > input.worktreeBytes ? "RUN_WORKTREE_LIMIT" : null),
      stop: () => stopContainer(bin, run.name, conf),
    });
  } finally {
    removed = await removeOwn(bin, run.name, conf);
  }
  if (failures.length > 0) throw failures[0];
  if (place.waiting) return removed ? { ok: "wait" } : { ok: false, problems: [leftover(run.name)] };
  if (end.refused !== undefined) {
    const stderr = call.mask(end.stderr).slice(0, 300).trim();
    const reason = place.ended ? `the container ended before its prompt, with code ${String(end.code)}` : "the container gave no report";
    const problems = !place.ended && end.refused.length > 0 ? [...end.refused] : [problem("CONTAINER_START", `${reason}${stderr === "" ? "" : `: ${stderr}`}`, 1)];
    return { ok: false, problems: removed ? problems : [...problems, leftover(run.name)] };
  }
  const limit = endLimit({ code: end.code, limit: end.limit, stopped });
  return { ok: true, end: { ...end, left: end.left || !removed, limit } };
}

/** The outcome with what failed after it: an end stays and carries it, anything else is refused with it. */
function withCleanup(outcome: Outcome, cleanup: readonly Problem[]): Outcome {
  if (cleanup.length === 0) return outcome;
  if (outcome.ok === true) return { ...outcome, cleanup };
  return { ok: false, problems: [...(outcome.ok === false ? outcome.problems : []), ...cleanup] };
}

/** Fills the run folder, opens the proxy and runs the container; what fails to close goes to `cleanup`. */
async function runWithProxy(attempt: Attempt, input: ContainerInput, login: string, cleanup: Problem[]): Promise<Outcome> {
  const { call } = attempt;
  let nonce: string;
  try {
    nonce = await fillFolder(attempt, input, login);
  } catch (error) {
    return { ok: false, problems: [problem("CONTAINER_START", `the run folder cannot be filled (${errorCode(error)})`, 1)] };
  }
  const proxy = await attempt.egress({ folder: join(input.folder, "egress"), run: call.run, root: call.root, allow: call.settings.egress, mask: call.mask });
  if (!proxy.ok) return { ok: false, problems: [proxy.problem] };
  try {
    return await runInFolder(attempt, input, nonce);
  } finally {
    await proxy.close().catch((error: unknown) => {
      cleanup.push(problem("CONTAINER_PROXY", `the proxy of the run cannot be closed (${errorCode(error)})`, 1));
    });
  }
}

/** The login copy, the run folder, the proxy and one `podman run`; nothing of them stays, or `cleanup` says what does. */
async function attemptRun(attempt: Attempt): Promise<Outcome> {
  const { call, runtime } = attempt;
  const home = call.invocation.env["HOME"] || homedir();
  const login = loginCopy({ text: await loginText(call, home), now: Date.now(), neededMs: call.settings.timeMs + LOGIN_MARGIN_MS });
  if (!login.ok) return { ok: false, problems: [login.problem] };
  const input = await containerInput(attempt, home);
  try {
    await makeRunFolder(input.folder);
  } catch (error) {
    return { ok: false, problems: [problem("CONTAINER_START", `the run folder cannot be made (${errorCode(error)})`, 1)] };
  }
  const cleanup: Problem[] = [];
  let outcome: Outcome;
  try {
    outcome = await runWithProxy(attempt, input, login.text, cleanup);
  } finally {
    await removeRunFolder(runtime, call.run.name).catch((error: unknown) => {
      cleanup.push(folderLeft(runtime, call.run.name, error));
    });
  }
  return withCleanup(outcome, cleanup);
}

/** The time awake since now, until `end`. */
function stopwatch(): { readonly elapsed: () => number; readonly end: () => void } {
  let total = 0;
  let last = performance.now();
  const elapsed = (): number => {
    const at = performance.now();
    total = awakeTime(total, at - last);
    last = at;
    return total;
  };
  // short steps: `awakeTime` counts a long gap as a sleep of the machine
  const timer = setInterval(elapsed, WAIT_STEP_MS);
  const end = (): void => {
    clearInterval(timer);
  };
  return { elapsed, end };
}

/** Waits for a free place with nothing of the run left; null on `go`. */
async function awaitPlace(attempt: Attempt, place: { readonly retryMs: number; readonly maxMs: number }, elapsed: () => number): Promise<Problem | null> {
  const max = attempt.call.settings.container.maxRuns;
  for (;;) {
    await sleep(place.retryMs);
    if (elapsed() >= place.maxMs) return problem("CONTAINER_BUSY", `no place for a container within ${String(place.maxMs / 1000)} seconds`, 1);
    const turn = await turnOf(attempt.bin, null, max);
    if (turn === "go") return null;
    if (typeof turn !== "string") return turn;
  }
}

/** Runs the engine in one limited container, after the refusals of `containerProblems`. */
export async function runContainer(call: EngineCall, ports: ContainerPorts = {}): Promise<EngineResult> {
  const egress = ports.egress ?? null;
  if (egress === null) return { ok: false, problems: [problem("CONTAINER_PROXY", "no proxy listens for this run", 1)] };
  if (call.settings.egress.length === 0) {
    return { ok: false, problems: [problem("CONTAINER_EGRESS_EMPTY", "runner.egress lists no place to reach; a container run needs it", 1)] };
  }
  const place = ports.place ?? { settleMs: 3000, retryMs: 10_000, maxMs: call.settings.timeMs };
  const attempt: Attempt = { call, egress, bin: ports.podman ?? PODMAN, runtime: ports.runtimeFolder ?? userRuntimeFolder(), settleMs: place.settleMs };
  // from the first lost place on, the starts count in the wait as much as the pauses
  let wait: ReturnType<typeof stopwatch> | undefined;
  try {
    for (;;) {
      const outcome = await attemptRun(attempt);
      if (outcome.ok !== "wait") return outcome;
      wait ??= stopwatch();
      const refusal = await awaitPlace(attempt, place, wait.elapsed);
      if (refusal !== null) return { ok: false, problems: [refusal] };
    }
  } finally {
    wait?.end();
  }
}
