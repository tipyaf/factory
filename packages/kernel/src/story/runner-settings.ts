import { parse } from "yaml";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import { egressPair, type EgressPair } from "./egress.ts";

/** How an agent is started. */
export type RunnerKind = "direct" | "container";

export interface ContainerSettings {
  /** Null when `memory_mb` is not set: it has no default. */
  readonly memoryBytes: number | null;
  readonly cpus: number;
  readonly processes: number;
  readonly worktreeBytes: number;
  readonly maxRuns: number;
}

export interface RunnerSettings {
  readonly container: ContainerSettings;
  readonly timeMs: number;
  readonly outputBytes: number;
  /** The only places a container run reaches. */
  readonly egress: readonly EgressPair[];
  /** The way of the agents that name one; absent means `direct`. */
  readonly runners: Readonly<Record<string, RunnerKind>>;
}

const AGENTS: readonly string[] = ["architect", "designer", "developer", "planner", "reviewer", "spec-writer", "test-author", "verifier"];
const AGENT_KEYS: readonly string[] = ["model", "effort", "cache_ttl", "runner"];

const KEYS = {
  time_minutes: { fallback: 45, max: 1440, unit: 60_000 },
  output_mb: { fallback: 20, max: 100, unit: 1_048_576 },
} as const;

type Key = keyof typeof KEYS;

const CONTAINER_KEYS = {
  memory_mb: { fallback: null, integer: true, min: 0, max: Infinity },
  cpus: { fallback: 2, integer: false, min: 0.01, max: Infinity },
  processes: { fallback: 512, integer: true, min: 0, max: Infinity },
  worktree_mb: { fallback: 1024, integer: false, min: 0, max: Infinity },
  max_containers: { fallback: 2, integer: true, min: 0, max: 16 },
} as const;

type ContainerKey = keyof typeof CONTAINER_KEYS;

const MB = 1_048_576;

function containerSettings(value: (key: ContainerKey) => number | null): ContainerSettings {
  const memory = value("memory_mb");
  return {
    memoryBytes: memory === null ? null : memory * MB,
    cpus: value("cpus") ?? CONTAINER_KEYS.cpus.fallback,
    processes: value("processes") ?? CONTAINER_KEYS.processes.fallback,
    worktreeBytes: Math.max(1, Math.floor((value("worktree_mb") ?? CONTAINER_KEYS.worktree_mb.fallback) * MB)),
    maxRuns: value("max_containers") ?? CONTAINER_KEYS.max_containers.fallback,
  };
}

function containerRule(key: ContainerKey): string {
  const { integer, min, max } = CONTAINER_KEYS[key];
  const kind = integer ? "an integer" : "a number";
  const least = min > 0 ? `at least ${String(min)}` : "above 0";
  return `runner.${key} must be ${kind} ${least}${max === Infinity ? "" : ` and at most ${String(max)}`}`;
}

function isMap(value: unknown): value is Record<string, unknown> {
  // A tagged collection (!!omap, !!set) is a Map or a Set, with no own key to read.
  return typeof value === "object" && value !== null && Object.getPrototypeOf(value) === Object.prototype;
}

function whole(value: number, key: Key): number {
  return Math.max(1, Math.floor(value * KEYS[key].unit));
}

const DEFAULTS: RunnerSettings = { container: containerSettings((key) => CONTAINER_KEYS[key].fallback), runners: {}, egress: [], timeMs: whole(KEYS.time_minutes.fallback, "time_minutes"), outputBytes: whole(KEYS.output_mb.fallback, "output_mb") };

function invalid(message: string): Problem {
  return problem("RUNNER_CONFIG_INVALID", message, 1);
}

function unreadable(message: string): { settings: RunnerSettings; problems: Problem[] } {
  return { settings: DEFAULTS, problems: [problem("PROJECT_INVALID", `.factory/project.yaml ${message}`, 1)] };
}

function readEgress(value: unknown): { egress: EgressPair[]; problems: Problem[] } {
  const rule = "runner.egress must be a list of `<host>:<port>` texts, each a lower-case host name and a port from 1 to 65535";
  const pairs = Array.isArray(value) ? value.map((item) => (typeof item === "string" ? egressPair(item) : null)) : [null];
  const egress = pairs.filter((pair) => pair !== null);
  return egress.length === pairs.length ? { egress, problems: [] } : { egress: [], problems: [invalid(rule)] };
}

function agentInvalid(message: string): Problem {
  return problem("AGENT_RUNNER_INVALID", message, 1);
}

function readAgentRunners(agents: unknown): { runners: Record<string, RunnerKind>; problems: Problem[] } {
  const runners: Record<string, RunnerKind> = {};
  const problems: Problem[] = [];
  if (agents === null || agents === undefined) return { runners, problems };
  if (!isMap(agents)) return { runners, problems: [agentInvalid("agents must be a map")] };
  for (const [agent, entry] of Object.entries(agents)) {
    if (entry === null || entry === undefined) continue;
    if (!isMap(entry)) {
      problems.push(agentInvalid(`agents.${agent} must be a map`));
      continue;
    }
    for (const key of Object.keys(entry)) {
      if (!AGENT_KEYS.includes(key)) problems.push(agentInvalid(`agents.${agent}.${key} is not a known key`));
    }
    const runner = entry["runner"];
    if (runner === null || runner === undefined) continue;
    if (!AGENTS.includes(agent)) problems.push(agentInvalid(`agents.${agent}.runner: ${agent} is not an agent`));
    else if (runner !== "direct" && runner !== "container") problems.push(agentInvalid(`agents.${agent}.runner must be direct or container`));
    else if (agent === "verifier" && runner === "container") {
      problems.push(problem("AGENT_RUNNER_VERIFIER", "agents.verifier.runner cannot be container: the gate's verifier works in the main checkout", 1));
    } else runners[agent] = runner;
  }
  return { runners, problems };
}

/** Reads `runner:` and the runner of each agent of `project.yaml`. Pure. */
export function readRunnerSettings(text: string): { settings: RunnerSettings; problems: Problem[] } {
  let data: unknown;
  try {
    data = parse(text);
  } catch (error) {
    return unreadable(`does not parse: ${((error as Error).message.split("\n")[0] ?? "").replace(/:$/, "")}`);
  }
  if (data === null || data === undefined) return { settings: DEFAULTS, problems: [] };
  if (!isMap(data)) return unreadable("must be a map");
  const agents = readAgentRunners(data["agents"]);
  const runner = data["runner"] ?? {};
  if (!isMap(runner)) return { settings: { ...DEFAULTS, runners: agents.runners }, problems: [invalid("runner must be a map"), ...agents.problems] };

  const problems = Object.keys(runner)
    .filter((key) => key !== "egress" && !Object.hasOwn(KEYS, key) && !Object.hasOwn(CONTAINER_KEYS, key))
    .map((key) => invalid(`runner.${key} is not a known key`));
  const read = (key: Key): number => {
    const { fallback, max } = KEYS[key];
    if (!Object.hasOwn(runner, key)) return whole(fallback, key);
    const value = runner[key];
    if (typeof value === "number" && value > 0 && value <= max) return whole(value, key);
    problems.push(invalid(`runner.${key} must be a number above 0 and at most ${String(max)}`));
    return whole(fallback, key);
  };
  const readContainer = (key: ContainerKey): number | null => {
    const { fallback, integer, min, max } = CONTAINER_KEYS[key];
    if (!Object.hasOwn(runner, key)) return fallback;
    const value = runner[key];
    const fits = integer ? Number.isSafeInteger(value) : Number.isFinite(value);
    if (fits && (value as number) > 0 && (value as number) >= min && (value as number) <= max) return value as number;
    problems.push(invalid(containerRule(key)));
    return fallback;
  };
  const list = readEgress(Object.hasOwn(runner, "egress") ? runner["egress"] : []);
  problems.push(...list.problems);
  const settings = { egress: list.egress, timeMs: read("time_minutes"), outputBytes: read("output_mb"), runners: agents.runners, container: containerSettings(readContainer) };
  return { settings, problems: [...problems, ...agents.problems] };
}
