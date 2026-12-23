import { parse } from "yaml";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";

export interface RunnerSettings {
  readonly timeMs: number;
  readonly outputBytes: number;
}

const KEYS = {
  time_minutes: { fallback: 45, max: 1440, unit: 60_000 },
  output_mb: { fallback: 20, max: 100, unit: 1_048_576 },
} as const;

type Key = keyof typeof KEYS;

function isMap(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function whole(value: number, key: Key): number {
  return Math.max(1, Math.floor(value * KEYS[key].unit));
}

const DEFAULTS: RunnerSettings = { timeMs: whole(KEYS.time_minutes.fallback, "time_minutes"), outputBytes: whole(KEYS.output_mb.fallback, "output_mb") };

function invalid(message: string): Problem {
  return problem("RUNNER_CONFIG_INVALID", message, 1);
}

function unreadable(message: string): { settings: RunnerSettings; problems: Problem[] } {
  return { settings: DEFAULTS, problems: [problem("PROJECT_INVALID", `.factory/project.yaml ${message}`, 1)] };
}

/** Reads `runner:` of `project.yaml`: the limits of one agent run. Pure. */
export function readRunnerSettings(text: string): { settings: RunnerSettings; problems: Problem[] } {
  let data: unknown;
  try {
    data = parse(text);
  } catch (error) {
    return unreadable(`does not parse: ${((error as Error).message.split("\n")[0] ?? "").replace(/:$/, "")}`);
  }
  if (data === null || data === undefined) return { settings: DEFAULTS, problems: [] };
  if (!isMap(data)) return unreadable("must be a map");
  const runner = data["runner"] ?? {};
  if (!isMap(runner)) return { settings: DEFAULTS, problems: [invalid("runner must be a map")] };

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
  return { settings: { timeMs: read("time_minutes"), outputBytes: read("output_mb") }, problems };
}
