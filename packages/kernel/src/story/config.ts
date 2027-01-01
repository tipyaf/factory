import { parse } from "yaml";
import { problem } from "../spec/common.ts";
import { parseSpecText, type Problem } from "../spec/read.ts";

/** What the story loop reads from `.factory/project.yaml`. */
export interface LoopConfig {
  readonly level: string;
  readonly mainBranch: string;
  readonly maxGreenRuns: number;
  /** `story_loop.infra_retry_delays_ms` (absent: `DEFAULT_INFRA_DELAYS`): the wait before each retry of an infrastructure failure (ADR-0042). */
  readonly infraRetryDelays?: readonly number[];
  /** `story_loop.review` (absent: off): `fx story run` runs the review and the fix round. */
  readonly review?: boolean;
  /** `story_loop.diagnose` (absent: off): a verifier diagnoses a defect before it is recorded (ADR-0042). */
  readonly diagnose?: boolean;
  /** Component ID → path and stack profile (relative to `.factory/`). */
  readonly components: Readonly<Record<string, ComponentConfig>>;
}

export interface ComponentConfig extends ScreenKeys {
  readonly path: string;
  readonly profile?: string;
  /** Globs (relative to the component) of decision files. */
  readonly businessLogic: readonly string[];
  /** Globs (relative to the component) of I/O files. */
  readonly io: readonly string[];
}

function textList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

/** The stages listed in `gates.verify` of `project.yaml`. Pure. */
export function readGateVerify(text: string): readonly string[] {
  try {
    return textList(record(record(parse(text))["gates"])["verify"]);
  } catch {
    return [];
  }
}

export const DEFAULT_INFRA_DELAYS: readonly number[] = [1000, 4000, 16000];

/** Reads the loop settings of `project.yaml`, with defaults for what is absent. Pure. */
export function readLoopConfig(text: string): LoopConfig {
  let data: Record<string, unknown>;
  try {
    data = record(parse(text));
  } catch {
    data = {};
  }
  const project = record(data["project"]);
  const level = project["autonomy_level"];
  const repositories = Array.isArray(project["repositories"]) ? (project["repositories"] as unknown[]) : [];
  const branch = record(repositories[0])["main_branch"];
  const max = record(data["story_loop"])["max_green_runs"];
  const delays = record(data["story_loop"])["infra_retry_delays_ms"];
  const components: Record<string, ComponentConfig> = {};
  for (const [id, value] of Object.entries(record(data["components"]))) {
    const path = record(value)["path"];
    const profile = record(value)["stack_profile"];
    if (typeof path !== "string") continue;
    const lists = { businessLogic: textList(record(value)["business_logic"]), io: textList(record(value)["io"]), ...screenKeys(record(value)) };
    components[id] = typeof profile === "string" ? { path, profile, ...lists } : { path, ...lists };
  }
  return {
    level: typeof level === "string" && /^L[0-4]$/.test(level) ? level : "unknown",
    mainBranch: typeof branch === "string" && branch !== "" ? branch : "main",
    maxGreenRuns: Number.isInteger(max) && (max as number) > 0 ? (max as number) : 3,
    components,
    ...(Array.isArray(delays) && delays.every((item) => Number.isInteger(item) && (item as number) >= 0) ? { infraRetryDelays: delays as number[] } : {}),
    ...(record(data["story_loop"])["review"] === true ? { review: true } : {}),
    ...(record(data["story_loop"])["diagnose"] === true ? { diagnose: true } : {}),
  };
}

export interface TestBudget {
  readonly max_tests_per_ac?: number;
}

/** The test budget per AC: the story's, else the project's, else 3. Pure. */
export function testBudget(story: TestBudget | undefined, project: TestBudget | undefined): number {
  return story?.max_tests_per_ac ?? project?.max_tests_per_ac ?? 3;
}

/** Reads a `{ max_tests_per_ac }` value; anything else is absent. Pure. */
export function readTestBudget(value: unknown): TestBudget | undefined {
  const max = record(value)["max_tests_per_ac"];
  return Number.isInteger(max) && (max as number) > 0 ? { max_tests_per_ac: max as number } : undefined;
}

/** Reads `tests.budget` of `project.yaml`. Pure. */
export function readProjectBudget(text: string): TestBudget | undefined {
  try {
    return readTestBudget(record(record(parse(text))["tests"])["budget"]);
  } catch {
    return undefined;
  }
}

export const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
export type Effort = (typeof EFFORTS)[number];

export const CACHE_TTLS = ["5m", "1h"] as const;
export type CacheTtl = (typeof CACHE_TTLS)[number];

/** The model, effort and prompt cache TTL one agent runs with (ADR-0063). */
export interface AgentSetting {
  readonly model?: string;
  readonly effort?: Effort;
  readonly cacheTtl?: CacheTtl;
}

export interface AgentSettings {
  readonly settings: Readonly<Record<string, AgentSetting>>;
  readonly problems: readonly Problem[];
}

function isEffort(value: unknown): value is Effort {
  return typeof value === "string" && (EFFORTS as readonly string[]).includes(value);
}

function isCacheTtl(value: unknown): value is CacheTtl {
  return typeof value === "string" && (CACHE_TTLS as readonly string[]).includes(value);
}

export interface CostCaps {
  /** USD cap of one story, or null when absent. */
  readonly story: number | null;
  /** USD cap of one request, or null when absent. */
  readonly request: number | null;
  readonly problems: readonly Problem[];
}

/** Reads `cost_caps:` of `project.yaml`: the USD caps and the invalid values (ADR-0066). Pure. */
export function readCostCaps(text: string): CostCaps {
  const parsed = parseProject(text);
  if (parsed.problem !== undefined) {
    const unparsed = [parsed.problem];
    return { story: null, request: null, problems: unparsed };
  }
  const data = parsed.data;
  const caps = record(data["cost_caps"]);
  const problems: Problem[] = [];
  const read = (key: "story" | "request"): number | null => {
    if (!(key in caps) || caps[key] === null) return null;
    const value = caps[key];
    if (typeof value === "number" && Number.isFinite(value) && value > 0) return value;
    problems.push(problem("COST_CAP_INVALID", `cost_caps.${key} must be a number greater than 0, got \`${JSON.stringify(value)}\``, 1));
    return null;
  };
  const story = read("story");
  const request = read("request");
  return { story, request, problems };
}

export interface SchedulerConfig {
  /** `scheduler.max_parallel`: the ceiling of requests run at once; 8 when absent, 1 when invalid. */
  readonly maxParallel: number;
  readonly problems: readonly Problem[];
}

/** Reads `scheduler:` of `project.yaml`: the parallelism ceiling, an integer from 1 to 8. Pure. */
export function readSchedulerConfig(text: string): SchedulerConfig {
  const parsed = parseProject(text);
  if (parsed.problem !== undefined) return { maxParallel: 1, problems: [parsed.problem] };
  const data = parsed.data;
  if ("scheduler" in data && (typeof data["scheduler"] !== "object" || data["scheduler"] === null || Array.isArray(data["scheduler"]))) {
    return { maxParallel: 1, problems: [problem("SCHEDULER_CONFIG_INVALID", "scheduler.max_parallel must be an integer from 1 to 8: `scheduler` must be a map", 1)] };
  }
  const scheduler = record(data["scheduler"]);
  if (!("max_parallel" in scheduler)) return { maxParallel: 8, problems: [] };
  const value = scheduler["max_parallel"];
  if (typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 8) return { maxParallel: value, problems: [] };
  return {
    maxParallel: 1,
    problems: [problem("SCHEDULER_CONFIG_INVALID", `scheduler.max_parallel must be an integer from 1 to 8, got \`${JSON.stringify(value)}\``, 1)],
  };
}

/** Reads `agents:` of `project.yaml`: the model and effort of each agent, and the invalid values. Pure. */
export function readAgentSettings(text: string): AgentSettings {
  const parsed = parseProject(text);
  if (parsed.problem !== undefined) return { settings: {}, problems: [parsed.problem] };
  const data = parsed.data;
  const settings: Record<string, AgentSetting> = {};
  const problems: Problem[] = [];
  for (const [agent, value] of Object.entries(record(data["agents"]))) {
    const entry = record(value);
    const setting: { model?: string; effort?: Effort; cacheTtl?: CacheTtl } = {};
    if ("model" in entry) {
      const model = entry["model"];
      if (typeof model === "string" && model.trim() !== "") setting.model = model;
      else problems.push(problem("AGENT_MODEL_INVALID", `agent \`${agent}\`: model must be a non-empty text`, 1));
    }
    if ("effort" in entry) {
      const effort = entry["effort"];
      if (isEffort(effort)) setting.effort = effort;
      else problems.push(problem("AGENT_EFFORT_INVALID", `agent \`${agent}\`: effort \`${String(effort)}\` is not one of ${EFFORTS.join(", ")}`, 1));
    }
    if ("cache_ttl" in entry) {
      const cacheTtl = entry["cache_ttl"];
      if (isCacheTtl(cacheTtl)) setting.cacheTtl = cacheTtl;
      else problems.push(problem("AGENT_CACHE_TTL_INVALID", `agent \`${agent}\`: cache_ttl \`${String(cacheTtl)}\` is not one of ${CACHE_TTLS.join(", ")}`, 1));
    }
    settings[agent] = setting;
  }
  return { settings, problems };
}

export interface PlaybookParts {
  readonly header: Readonly<Record<string, unknown>>;
  readonly body: string;
}

/** Splits a playbook text into its front matter values and its body; a text without front matter is all body. Pure. */
export function splitPlaybook(text: string): PlaybookParts {
  const read = parseSpecText(text);
  if (!read.ok) return { header: {}, body: text };
  return { header: read.file.frontMatter, body: read.file.body.replace(/^(?:[ \t]*\r?\n)+/, "") };
}

/** The settings of a run: the project setting wins over the playbook header's effort (ADR-0063). Pure. */
export function resolveAgentSettings(header: Readonly<Record<string, unknown>>, project: AgentSetting | undefined): AgentSetting {
  const effort = project?.effort ?? (isEffort(header["effort"]) ? header["effort"] : undefined);
  return {
    ...(project?.model === undefined ? {} : { model: project.model }),
    ...(effort === undefined ? {} : { effort }),
    ...(project?.cacheTtl === undefined ? {} : { cacheTtl: project.cacheTtl }),
  };
}

type ParsedProject = { readonly data: Record<string, unknown>; readonly problem?: undefined } | { readonly problem: Problem };

function parseProject(text: string): ParsedProject {
  try {
    return { data: record(parse(text)) };
  } catch (error) {
    const { message, linePos } = error as Error & { readonly linePos?: readonly { readonly line: number }[] };
    const first = (message.split("\n")[0] ?? "").replace(/:$/, "");
    return { problem: problem("PROJECT_INVALID", `.factory/project.yaml does not parse: ${first}`, linePos?.[0]?.line ?? 1) };
  }
}

export interface CommitAddresses {
  /** Whether the identities of git are judged before a command that can commit. */
  readonly noReply: boolean;
  readonly problems: readonly Problem[];
}

/** Reads `project.commit_addresses` of `project.yaml`: absent, `no-reply`, or refused. Pure. */
export function readCommitAddresses(text: string): CommitAddresses {
  const parsed = parseProject(text);
  // A file that does not parse cannot say the check is off; its own problem is reported by the command.
  if (parsed.problem !== undefined) return { noReply: true, problems: [] };
  const project = record(parsed.data["project"]);
  if (!("commit_addresses" in project)) return { noReply: false, problems: [] };
  if (project["commit_addresses"] === "no-reply") return { noReply: true, problems: [] };
  return { noReply: false, problems: [problem("EMAIL_IDENTITY", "project.commit_addresses of .factory/project.yaml must be `no-reply` or absent", 1)] };
}

interface ScreenKeys {
  /** `has_screens` of a component; absent when it declares nothing. */
  readonly hasScreens?: boolean;
  /** `screen_paths`: globs (relative to the component) of its screens. */
  readonly screenPaths?: readonly string[];
}

function screenKeys(value: Record<string, unknown>): ScreenKeys {
  const has = value["has_screens"];
  const paths = textList(value["screen_paths"]);
  return { ...(typeof has === "boolean" ? { hasScreens: has } : {}), ...(paths.length === 0 ? {} : { screenPaths: paths }) };
}
