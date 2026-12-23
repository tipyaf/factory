import { posix } from "node:path";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import type { LiveRun, LiveState } from "./live-run.ts";
import type { RunLimitCode } from "./run-limits.ts";
import type { ContainerSettings } from "./runner-settings.ts";
import { toolProblem, type ToolFacts } from "./sandbox.ts";

export const PODMAN = "/usr/bin/podman";

export interface PathFacts {
  readonly path: string;
  readonly real: string | null;
}

export interface ContainerFacts {
  readonly platform: string;
  readonly podman: ToolFacts | null;
  /** The real path of the main checkout. */
  readonly checkout: string;
  readonly workdir: PathFacts;
  readonly uid?: number;
  readonly runtimeFolder?: { readonly uid: number; readonly mode: number; readonly folder: boolean } | null;
  /** The engine and Node. */
  readonly programs?: readonly PathFacts[];
  readonly readablePaths?: readonly PathFacts[];
  readonly protectedPaths?: readonly PathFacts[];
  readonly machineMemory?: number;
  readonly container?: ContainerSettings;
}

function under(path: string, folder: string): boolean {
  return path.startsWith(`${folder}/`);
}

/** True for a path the container sees at the same place. */
function mounted(path: string, checkout: string): boolean {
  const clean = posix.normalize(path);
  if (["/usr", "/opt"].some((folder) => clean === folder || under(clean, folder))) return true;
  return under(clean, checkout) && clean.slice(checkout.length + 1).split("/").includes("node_modules");
}

function workdirProblem(facts: ContainerFacts): string | null {
  const { path, real } = facts.workdir;
  if (path === facts.checkout || real === facts.checkout) return `${path} is the main checkout; a container run works in a worktree`;
  if (path !== real) return `${path} is not its own real path (a link, or missing)`;
  for (const item of facts.protectedPaths ?? []) {
    // a component path with `..` would mount a folder of the machine
    if (!under(posix.normalize(item.path), path)) return `${item.path} is a protected path outside the worktree`;
    if (item.real !== null && item.real !== item.path) return `${item.path} is reached through a link`;
    if (item.real === null && item.path === `${path}/.git`) return `${item.path} does not exist`;
  }
  return null;
}

function memoryProblem({ container, machineMemory }: ContainerFacts): string | null {
  if (container === undefined) return null;
  if (container.memoryBytes === null) return "runner.memory_mb is not set; a container run needs it";
  if (machineMemory === undefined || container.maxRuns * container.memoryBytes <= machineMemory) return null;
  return `${String(container.maxRuns)} runs of ${String(container.memoryBytes)} bytes are above the ${String(machineMemory)} bytes of the machine`;
}

function pathProblem(facts: ContainerFacts): string | null {
  for (const { path, real } of [...(facts.programs ?? []), ...(facts.readablePaths ?? [])]) {
    const outside = [path, ...(real === null ? [] : [real])].find((item) => !mounted(item, facts.checkout));
    if (outside !== undefined) return `${outside} is not under /usr or /opt, so the container cannot see it`;
  }
  return null;
}

function userProblem({ uid }: ContainerFacts): string | null {
  return uid === 0 ? "the user of the run is uid 0 (root); a container run needs a user with no rights over the machine" : null;
}

function runtimeProblem({ runtimeFolder, uid }: ContainerFacts): string | null {
  if (runtimeFolder === undefined) return null;
  const safe = runtimeFolder !== null && runtimeFolder.folder && (uid === undefined || runtimeFolder.uid === uid) && (runtimeFolder.mode & 0o077) === 0;
  return safe ? null : "the user's runtime folder must exist, belong to the user and be closed to others";
}

/** Why a container run cannot start on this machine or in this folder. Pure. */
export function containerProblems(facts: ContainerFacts): Problem[] {
  if (facts.platform !== "linux") return [problem("CONTAINER_PLATFORM", `the platform is ${facts.platform}; a container run needs Linux`, 1)];
  const problems: Problem[] = [];
  const podman = toolProblem(PODMAN, facts.podman);
  if (podman !== null) problems.push(problem("CONTAINER_PODMAN", podman, 1));
  const checks = [
    ["CONTAINER_START", userProblem(facts)],
    ["CONTAINER_WORKDIR", workdirProblem(facts)],
    ["CONTAINER_MEMORY", memoryProblem(facts)],
    ["CONTAINER_PATH", pathProblem(facts)],
    ["CONTAINER_RUNTIME_FOLDER", runtimeProblem(facts)],
  ] as const;
  for (const [code, message] of checks) if (message !== null) problems.push(problem(code, message, 1));
  return problems;
}

export type LoginCopy = { readonly ok: true; readonly text: string } | { readonly ok: false; readonly problem: Problem };

const LOGIN_FIELDS = ["accessToken", "expiresAt", "scopes", "subscriptionType", "rateLimitTier"] as const;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parsed(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** The login a container gets: no refresh token, and only when it lasts the whole need. A message never quotes the text. Pure. */
export function loginCopy(input: { readonly text: string | undefined; readonly now: number; readonly neededMs: number }): LoginCopy {
  const refused = (reason: string): LoginCopy => ({
    ok: false,
    problem: problem("CONTAINER_LOGIN", `${reason}; renew the login by a \`direct\` run or by hand`, 1),
  });
  if (input.text === undefined) return refused("there is no login file");
  const data = parsed(input.text);
  if (data === undefined) return refused("the login file is not JSON");
  const oauth = isObject(data) ? data["claudeAiOauth"] : undefined;
  if (!isObject(oauth) || typeof oauth["accessToken"] !== "string" || oauth["accessToken"] === "") return refused("the login has no access token");
  const expiresAt = oauth["expiresAt"];
  if (typeof expiresAt !== "number") return refused("the login does not say when it ends");
  if (expiresAt < input.now + input.neededMs) return refused("the login ends before the run can");
  const kept = Object.fromEntries(LOGIN_FIELDS.filter((key) => Object.hasOwn(oauth, key)).map((key) => [key, oauth[key]]));
  return { ok: true, text: JSON.stringify({ claudeAiOauth: kept }) };
}

export interface ContainerInput {
  readonly run: LiveRun;
  readonly checkout: string;
  /** The run folder. */
  readonly folder: string;
  readonly home: string;
  readonly uid: number;
  readonly gid: number;
  readonly node: string;
  readonly workdir: string;
  readonly modules: readonly string[];
  readonly protectedPaths: readonly string[];
  readonly timeMs: number;
  readonly memoryBytes: number;
  readonly cpus: number;
  readonly processes: number;
  readonly worktreeBytes: number;
}

const SYSTEM_PATHS = ["/etc/ssl/certs/ca-certificates.crt", "/etc/claude-code/managed-settings.json", "/etc/ld.so.cache", "/etc/nsswitch.conf"] as const;
/** How long after the kernel's time limit Podman ends a container by itself. */
const TIMEOUT_MARGIN_S = 120;

/** The read-only mounts, each as its source and its target. */
export function readOnlyMounts(input: Pick<ContainerInput, "folder" | "home" | "modules" | "protectedPaths">): (readonly [string, string])[] {
  const same = ["/usr", "/opt", ...input.modules, ...SYSTEM_PATHS, ...input.protectedPaths].map((path) => [path, path] as const);
  return [
    ...same,
    [`${input.folder}/entry.ts`, "/run/factory/entry.ts"],
    [`${input.folder}/call.json`, "/run/factory/call.json"],
    [`${input.folder}/login.json`, `${input.home}/.claude/.credentials.json`],
    [`${input.folder}/egress`, "/run/factory/egress"],
  ];
}

/** The arguments of `podman run`. Pure. */
export function containerArgs(input: ContainerInput): string[] {
  const { run, workdir, home } = input;
  const memory = String(input.memoryBytes);
  const labels = [`factory.run=${run.name}`, `factory.checkout=${input.checkout}`, `factory.pid=${String(run.pid)}`, `factory.process-start=${run.process_start ?? ""}`];
  return [
    "run",
    "--interactive",
    "--read-only",
    "--read-only-tmpfs=false",
    "--network", "none",
    "--http-proxy=false",
    "--log-driver", "none",
    "--cap-drop", "all",
    "--security-opt", "no-new-privileges",
    "--security-opt", "unmask=/proc/*",
    "--userns", "keep-id",
    "--user", `${String(input.uid)}:${String(input.gid)}`,
    "--pid", "private",
    "--ipc", "private",
    "--uts", "private",
    "--ulimit", "core=0:0",
    "--pull", "never",
    "--memory", memory,
    "--memory-swap", memory,
    "--cpus", String(input.cpus),
    "--pids-limit", String(input.processes),
    "--ulimit", `fsize=${String(input.worktreeBytes)}:${String(input.worktreeBytes)}`,
    "--timeout", String(Math.ceil(input.timeMs / 1000) + TIMEOUT_MARGIN_S),
    "--name", run.name,
    ...labels.flatMap((label) => ["--label", label]),
    ...readOnlyMounts(input).flatMap(([source, target]) => ["--volume", `${source}:${target}:ro`]),
    "--volume", `${workdir}:${workdir}:rw`,
    "--tmpfs", "/tmp:rw,nosuid,nodev,mode=1777",
    "--tmpfs", `${home}:rw,nosuid,nodev`,
    "--rootfs", `${input.folder}/root`,
    input.node,
    "/run/factory/entry.ts",
  ];
}

function cpuFits(text: unknown, cpus: number): boolean {
  const found = typeof text === "string" ? /^(\d+) (\d+)$/.exec(text) : null;
  return found !== null && Math.abs(Number(found[1]) - cpus * Number(found[2])) <= 1;
}

/** Judges the report line of the entry program. Pure. */
export function entryProblems(line: string, expected: { readonly nonce: string; readonly container: ContainerSettings; readonly uid: number }): Problem[] {
  const report = parsed(line);
  const refused = (code: string, message: string): Problem[] => [problem(code, message, 1)];
  if (!isObject(report) || report["factory"] !== "container-check") return refused("CONTAINER_START", "the container gave no report");
  const { sandbox, limits, uid } = report;
  if (!isObject(sandbox) || !isObject(limits)) return refused("CONTAINER_START", "the report of the container is not complete");
  if (uid !== expected.uid) return refused("CONTAINER_START", "the container does not run as the user of the run");
  const output = typeof sandbox["output"] === "string" ? sandbox["output"] : "";
  if (sandbox["code"] !== 0 || !output.split("\n").includes(expected.nonce)) {
    return refused("CONTAINER_SANDBOX", `the nested sandbox does not start in the container: ${(output.split("\n")[0] ?? "").slice(0, 300)}`);
  }
  const { memoryBytes, processes, cpus } = expected.container;
  const wrong = [
    ...(limits["memory"] === String(memoryBytes) ? [] : ["memory"]),
    ...(limits["pids"] === String(processes) ? [] : ["processes"]),
    ...(cpuFits(limits["cpu"], cpus) ? [] : ["CPU"]),
  ];
  return wrong.length === 0 ? [] : refused("CONTAINER_LIMITS", `the container does not have the limit asked for: ${wrong.join(", ")}`);
}

const ENDED = ["exited", "stopped", "dead"];
const NOT_STARTED = ["created", "initialized"];

/** True when the container `own` is no longer there to get its prompt: its end is no lack of a place. Pure. */
export function ownEnded(containers: readonly { readonly name: string; readonly state: string }[], own: string): boolean {
  return !containers.some((item) => item.name === own && !ENDED.includes(item.state));
}

/** Whether the container `own`, or a new one when null, has one of the `max` places. Pure. */
export function placeTurn(
  containers: readonly { readonly name: string; readonly createdAt: number; readonly state: string; readonly kernel: LiveState }[],
  own: string | null,
  max: number,
): "go" | "wait" {
  const taken = containers
    .filter((item) => !ENDED.includes(item.state) && !(NOT_STARTED.includes(item.state) && item.kernel === "dead"))
    .sort((a, b) => a.createdAt - b.createdAt || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  if (own === null) return taken.length < max ? "go" : "wait";
  const index = taken.findIndex((item) => item.name === own);
  return index >= 0 && index < max ? "go" : "wait";
}

/** The limit of a run that got its prompt: a stop of the kernel keeps its own reason, whatever the code. Pure. */
export function endLimit(end: { readonly code: number; readonly limit: RunLimitCode | null; readonly stopped: boolean }): RunLimitCode | null {
  if (end.limit !== null) return end.limit;
  if (end.stopped) return null;
  if (end.code === 98) return "RUN_MEMORY_LIMIT";
  return end.code === 137 ? "RUN_CONTAINER_KILLED" : null;
}

/** The containers of this checkout whose kernel process is dead. Pure. */
export function leftovers(
  containers: readonly { readonly name: string; readonly checkout: string; readonly pid: number; readonly processStart: string | null }[],
  checkout: string,
  state: (pid: number, start: string | null) => LiveState,
): string[] {
  return containers.filter((item) => item.checkout === checkout && state(item.pid, item.processStart) === "dead").map((item) => item.name);
}
