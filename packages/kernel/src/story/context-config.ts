import { parse } from "yaml";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import type { StepRecord } from "./steps.ts";

export const CONTEXT_MODES = ["measure", "enforce"] as const;
export type ContextMode = (typeof CONTEXT_MODES)[number];

/** The `context:` configuration of `project.yaml` (ADR-0070). */
export interface ContextConfig {
  readonly mode: ContextMode;
  readonly working_window: number;
  readonly watch: number;
  readonly handoff: number;
  readonly hard: number;
  readonly max_restarts: number;
}

export type ContextBand = "ok" | "watch" | "handoff" | "hard";

export interface ContextConfigResult {
  readonly config: ContextConfig;
  readonly problems: readonly Problem[];
}

export const DEFAULT_CONTEXT: ContextConfig = { mode: "measure", working_window: 150000, watch: 35, handoff: 55, hard: 60, max_restarts: 2 };

type NumberKey = "working_window" | "watch" | "handoff" | "hard" | "max_restarts";

export const CONTEXT_BOUNDS: Readonly<Record<NumberKey, { readonly min: number; readonly max: number }>> = {
  watch: { min: 30, max: 50 },
  handoff: { min: 50, max: 55 },
  hard: { min: 60, max: 60 },
  working_window: { min: 100000, max: 400000 },
  max_restarts: { min: 0, max: 3 },
};

const WINDOW_STEP = 25000;
const NUMBER_KEYS: readonly NumberKey[] = ["working_window", "watch", "handoff", "hard", "max_restarts"];
const KEYS: readonly string[] = ["mode", ...NUMBER_KEYS];
/** The only keys a tuning record may change. */
const TUNABLE: readonly string[] = ["mode", "watch"];

function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function isMapping(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isMode(value: unknown): value is ContextMode {
  return typeof value === "string" && (CONTEXT_MODES as readonly string[]).includes(value);
}

/** The value a number is forced to: on the step of the window, then inside the bounds. */
function forcedNumber(key: NumberKey, value: number): number {
  const { min, max } = CONTEXT_BOUNDS[key];
  const stepped = key === "working_window" ? Math.floor(value / WINDOW_STEP + 0.5) * WINDOW_STEP : value;
  return Math.min(max, Math.max(min, stepped));
}

/** JSON.stringify turns `.inf` and `.nan` into `null`; name them as they are. */
function describeGiven(given: unknown): string {
  return typeof given === "number" ? String(given) : JSON.stringify(given);
}

function invalid(key: string, given: unknown, used: unknown): Problem {
  return problem("CONTEXT_CONFIG_INVALID", `context.${key}: \`${describeGiven(given)}\` is not valid, \`${String(used)}\` used`, 1);
}

/** Reads one value of a key: the value used, with its problem when there is one. */
function readKey(key: string, given: unknown, kept: ContextConfig[keyof ContextConfig], problems: Problem[]): ContextConfig[keyof ContextConfig] {
  if (key === "mode") {
    if (isMode(given)) return given;
    problems.push(invalid(key, given, kept));
    return kept;
  }
  if (typeof given !== "number" || !Number.isInteger(given)) {
    problems.push(invalid(key, given, kept));
    return kept;
  }
  const used = forcedNumber(key as NumberKey, given);
  if (used !== given) problems.push(problem("CONTEXT_CONFIG_CLAMPED", `context.${key}: \`${String(given)}\` is outside its bounds or step, \`${String(used)}\` used`, 1));
  return used;
}

function withKey(config: ContextConfig, key: string, value: ContextConfig[keyof ContextConfig]): ContextConfig {
  return { ...config, [key]: value };
}

function readMapping(mapping: Record<string, unknown>, base: ContextConfig, problems: Problem[]): ContextConfig {
  let config = base;
  for (const [key, given] of Object.entries(mapping)) {
    if (!KEYS.includes(key)) {
      problems.push(problem("CONTEXT_CONFIG_UNKNOWN", `context.${key}: unknown key, ignored`, 1));
      continue;
    }
    config = withKey(config, key, readKey(key, given, config[key as keyof ContextConfig], problems));
  }
  return config;
}

/** Reads `context:` of `project.yaml`: the configuration and its problems, which are warnings (ADR-0070). Pure. */
export function readContextConfig(text: string): ContextConfigResult {
  let data: Record<string, unknown>;
  try {
    data = record(parse(text));
  } catch {
    data = {};
  }
  const context = data["context"];
  if (context === undefined || context === null) return { config: DEFAULT_CONTEXT, problems: [] };
  const problems: Problem[] = [];
  if (!isMapping(context)) {
    problems.push(invalid("context", context, "the defaults"));
    return { config: DEFAULT_CONTEXT, problems };
  }
  return { config: readMapping(context, DEFAULT_CONTEXT, problems), problems };
}

/** Forces a whole configuration inside the bounds, as `readContextConfig` does key by key. Pure. */
export function forceBounds(config: ContextConfig): ContextConfigResult {
  const problems: Problem[] = [];
  let forced = DEFAULT_CONTEXT;
  for (const key of KEYS) forced = withKey(forced, key, readKey(key, config[key as keyof ContextConfig], DEFAULT_CONTEXT[key as keyof ContextConfig], problems));
  return { config: forced, problems };
}

/** The band of a size: the highest one whose limit is at most the size. Pure. */
export function bandOf(size: number, config: Pick<ContextConfig, "working_window" | "watch" | "handoff" | "hard">): ContextBand {
  const reached = (pct: number): boolean => (pct * config.working_window) / 100 <= size;
  if (reached(config.hard)) return "hard";
  if (reached(config.handoff)) return "handoff";
  if (reached(config.watch)) return "watch";
  return "ok";
}

export interface Crossings {
  readonly watch: number | null;
  readonly handoff: number | null;
  readonly hard: number | null;
}

/** The first turn of each band in a series (entry `i` is turn `i * step + 1`), `null` when none. Pure. */
export function crossings(series: readonly number[], step: number, config: Pick<ContextConfig, "working_window" | "watch" | "handoff" | "hard">): Crossings {
  const first = (band: "watch" | "handoff" | "hard"): number | null => {
    const rank = { ok: 0, watch: 1, handoff: 2, hard: 3 };
    const index = series.findIndex((size) => rank[bandOf(size, config)] >= rank[band]);
    return index < 0 ? null : index * step + 1;
  };
  return { watch: first("watch"), handoff: first("handoff"), hard: first("hard") };
}

/** The project's configuration with the last `context_tuned` record laid over it: only `mode` (downwards) and `watch`. Pure. */
export function effectiveContextConfig(projectText: string, steps: readonly StepRecord[]): ContextConfigResult {
  const project = readContextConfig(projectText);
  const tuned = steps.filter((item) => item.step === "context_tuned");
  const last = tuned[tuned.length - 1];
  if (last === undefined) return project;
  const problems: Problem[] = [];
  const after: unknown = last.after;
  if (!isMapping(after)) {
    problems.push(invalid("after", after, "the project's configuration"));
    return { config: project.config, problems: [...project.problems, ...problems] };
  }
  let config = project.config;
  for (const [key, given] of Object.entries(after)) {
    if (!KEYS.includes(key)) {
      problems.push(problem("CONTEXT_CONFIG_UNKNOWN", `context_tuned.after.${key}: unknown key, ignored`, 1));
      continue;
    }
    const own = project.config[key as keyof ContextConfig];
    if (TUNABLE.includes(key)) {
      if (key === "mode" && given === "enforce" && own === "measure") {
        problems.push(problem("CONTEXT_CONFIG_INVALID", `context.${key}: not tunable to \`enforce\`, \`${own}\` used`, 1));
        continue;
      }
      config = withKey(config, key, readKey(key, given, config[key as keyof ContextConfig], problems));
      continue;
    }
    const read: Problem[] = [];
    readKey(key, given, own, read);
    if (read.some((item) => item.code === "CONTEXT_CONFIG_INVALID")) problems.push(...read);
    else if (given !== own) problems.push(problem("CONTEXT_CONFIG_INVALID", `context.${key}: not tunable, \`${String(given)}\` given, \`${String(own)}\` used`, 1));
  }
  const forced = forceBounds(config);
  return { config: forced.config, problems: [...project.problems, ...problems, ...forced.problems] };
}
