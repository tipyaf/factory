import { addTokens, NO_TOKENS, type Tokens } from "./claude-code-output.ts";
import type { RunRecord } from "./record.ts";

export type GroupBy = "agent" | "target" | "step" | "request" | "effort";

export interface ReportOptions {
  readonly by: GroupBy;
  /** A request (`REQ-010`) or story (`REQ-010/S-1`) ID; every run when absent. */
  readonly target?: string;
  /** Only the runs of this agent; every agent when absent. */
  readonly agent?: string;
  /** Only the runs whose `at` is not before this ISO date or time; every run when absent. */
  readonly since?: string;
}

export interface ReportGroup {
  readonly key: string;
  readonly runs: number;
  readonly tokens: { readonly total: Tokens; readonly median: Tokens };
  /** Sum of computed costs, or reported ones where none was computed; null when no run has a cost. */
  readonly cost: number | null;
  /** True when a reported cost stands in for a computed one. */
  readonly cost_estimated: boolean;
  readonly median_duration_ms: number | null;
  /** cache read / (input + cache writes + cache read); null when there are no input tokens. */
  readonly cache_read_share: number | null;
  /** Distinct targets of the group; only for `by` `effort`. */
  readonly stories?: number;
  /** Runs with `attempt` above 1; only for `by` `effort`. */
  readonly retried?: number;
}

export interface RunsReport {
  readonly by: GroupBy;
  readonly target: string | null;
  readonly groups: readonly ReportGroup[];
}

const CATEGORIES = ["input", "cache_write_5m", "cache_write_1h", "cache_read", "output"] as const;

/** Whether the text is an ISO date (`2026-12-16`) or an ISO date-time that names a real instant. Pure. */
export function isIsoDate(text: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?)?$/.test(text) || Number.isNaN(Date.parse(text))) return false;
  const day = text.slice(0, 10);
  // V8 rolls 2026-02-30 over to March: the day must name itself.
  return new Date(`${day}T00:00:00Z`).toISOString().startsWith(day);
}

export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const upper = sorted[middle] ?? 0;
  return sorted.length % 2 === 1 ? upper : ((sorted[middle - 1] ?? 0) + upper) / 2;
}

function selected(record: RunRecord, target: string | undefined): boolean {
  return target === undefined || record.target === target || record.target.startsWith(`${target}/`);
}

function keyOf(record: RunRecord, by: GroupBy): string {
  if (by === "effort") return record.effort ?? "none";
  if (by === "request") {
    const request = record.target.split("/")[0] ?? record.target;
    return record.step === "verify" ? `${request} gates` : request;
  }
  return record[by];
}

function group(key: string, runs: readonly RunRecord[], by: GroupBy): ReportGroup {
  const total = runs.map((run) => run.tokens).reduce(addTokens, NO_TOKENS);
  const medians = Object.fromEntries(CATEGORIES.map((category) => [category, median(runs.map((run) => run.tokens[category])) ?? 0])) as unknown as Tokens;
  const costs = runs.map((run) => run.cost_computed ?? run.cost_reported).filter((cost) => cost !== null);
  const inputs = total.input + total.cache_write_5m + total.cache_write_1h + total.cache_read;
  const effort = by === "effort" ? { stories: new Set(runs.map((run) => run.target)).size, retried: runs.filter((run) => run.attempt > 1).length } : {};
  return {
    key,
    runs: runs.length,
    tokens: { total, median: medians },
    cost: costs.length === 0 ? null : Math.round(costs.reduce((sum, cost) => sum + cost, 0) * 1_000_000) / 1_000_000,
    cost_estimated: runs.some((run) => run.cost_computed === null && run.cost_reported !== null),
    median_duration_ms: median(runs.map((run) => run.duration_ms).filter((duration) => duration !== null)),
    cache_read_share: inputs === 0 ? null : total.cache_read / inputs,
    ...effort,
  };
}

/** Groups run records and computes their figures (REQ-005/S-4). Pure. */
export function buildReport(records: readonly RunRecord[], options: ReportOptions): RunsReport {
  const groups = new Map<string, RunRecord[]>();
  for (const record of records) {
    if (!selected(record, options.target)) continue;
    if (options.agent !== undefined && record.agent !== options.agent) continue;
    if (options.since !== undefined && Date.parse(record.at) < Date.parse(options.since)) continue;
    const key = keyOf(record, options.by);
    groups.set(key, [...(groups.get(key) ?? []), record]);
  }
  const keys = [...groups.keys()].sort();
  return { by: options.by, target: options.target ?? null, groups: keys.map((key) => group(key, groups.get(key) ?? [], options.by)) };
}

function shown(value: number | null): string {
  return value === null ? "-" : String(value);
}

/** The report as text, one block per group. */
export function formatReport(report: RunsReport): string {
  if (report.groups.length === 0) return "No runs.\n";
  const lines: string[] = [];
  for (const item of report.groups) {
    const cost = `${shown(item.cost)}${item.cost_estimated ? "*" : ""}`;
    const share = item.cache_read_share === null ? "-" : item.cache_read_share.toFixed(2);
    const runs = `${String(item.runs)} run${item.runs === 1 ? "" : "s"}`;
    lines.push(`${item.key}: ${runs}, cost ${cost} USD, median duration ${shown(item.median_duration_ms)} ms, cache read share ${share}`);
    if (item.stories !== undefined && item.retried !== undefined) {
      const perStory = item.stories === 0 ? 0 : item.retried / item.stories;
      lines.push(`  stories ${String(item.stories)}, runs after a refused attempt ${String(item.retried)}, per story ${perStory.toFixed(2)}`);
    }
    for (const category of CATEGORIES) {
      lines.push(`  ${category}: total ${String(item.tokens.total[category])}, median ${String(item.tokens.median[category])}`);
    }
  }
  if (report.groups.some((item) => item.cost_estimated)) lines.push("* includes the cost Claude Code reported where none was computed");
  return lines.join("\n") + "\n";
}
