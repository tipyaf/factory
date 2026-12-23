import { parse } from "yaml";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";

/** How an agent is started. */
export type RunnerKind = "direct" | "container";

export interface RunnerSettings {
  readonly timeMs: number;
  readonly outputBytes: number;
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

function isMap(value: unknown): value is Record<string, unknown> {
  // A tagged collection (!!omap, !!set) is a Map or a Set, with no own key to read.
  return typeof value === "object" && value !== null && Object.getPrototypeOf(value) === Object.prototype;
}

function whole(value: number, key: Key): number {
  return Math.max(1, Math.floor(value * KEYS[key].unit));
}

const DEFAULTS: RunnerSettings = { runners: {}, timeMs: whole(KEYS.time_minutes.fallback, "time_minutes"), outputBytes: whole(KEYS.output_mb.fallback, "output_mb") };

function invalid(message: string): Problem {
  return problem("RUNNER_CONFIG_INVALID", message, 1);
}

function unreadable(message: string): { settings: RunnerSettings; problems: Problem[] } {
  return { settings: DEFAULTS, problems: [problem("PROJECT_INVALID", `.factory/project.yaml ${message}`, 1)] };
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
    .filter((key) => !Object.hasOwn(KEYS, key))
    .map((key) => invalid(`runner.${key} is not a known key`));
  const read = (key: Key): number => {
    const { fallback, max } = KEYS[key];
    if (!Object.hasOwn(runner, key)) return whole(fallback, key);
    const value = runner[key];
    if (typeof value === "number" && value > 0 && value <= max) return whole(value, key);
    problems.push(invalid(`runner.${key} must be a number above 0 and at most ${String(max)}`));
    return whole(fallback, key);
  };
  const settings = { timeMs: read("time_minutes"), outputBytes: read("output_mb"), runners: agents.runners };
  return { settings, problems: [...problems, ...agents.problems] };
}
