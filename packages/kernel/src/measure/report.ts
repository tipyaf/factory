import { addTokens, NO_TOKENS, type Tokens } from "./claude-code-output.ts";
import type { RunRecord } from "./record.ts";

export type GroupBy = "agent" | "target" | "step" | "request";

export interface ReportOptions {
  readonly by: GroupBy;
  /** A request (`REQ-010`) or story (`REQ-010/S-1`) ID; every run when absent. */
  readonly target?: string;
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
}

export interface RunsReport {
  readonly by: GroupBy;
  readonly target: string | null;
  readonly groups: readonly ReportGroup[];
}

const CATEGORIES = ["input", "cache_write_5m", "cache_write_1h", "cache_read", "output"] as const;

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

function group(key: string, runs: readonly RunRecord[]): ReportGroup {
  const total = runs.map((run) => run.tokens).reduce(addTokens, NO_TOKENS);
  const medians = Object.fromEntries(CATEGORIES.map((category) => [category, median(runs.map((run) => run.tokens[category])) ?? 0])) as unknown as Tokens;
  const costs = runs.map((run) => run.cost_computed ?? run.cost_reported).filter((cost) => cost !== null);
  const inputs = total.input + total.cache_write_5m + total.cache_write_1h + total.cache_read;
  return {
    key,
    runs: runs.length,
    tokens: { total, median: medians },
    cost: costs.length === 0 ? null : Math.round(costs.reduce((sum, cost) => sum + cost, 0) * 1_000_000) / 1_000_000,
    cost_estimated: runs.some((run) => run.cost_computed === null && run.cost_reported !== null),
    median_duration_ms: median(runs.map((run) => run.duration_ms).filter((duration) => duration !== null)),
    cache_read_share: inputs === 0 ? null : total.cache_read / inputs,
  };
}

/** Groups run records and computes their figures (REQ-005/S-4). Pure. */
export function buildReport(records: readonly RunRecord[], options: ReportOptions): RunsReport {
  const groups = new Map<string, RunRecord[]>();
  for (const record of records) {
    if (!selected(record, options.target)) continue;
    const key = options.by === "request" ? (record.target.split("/")[0] ?? record.target) : record[options.by];
    groups.set(key, [...(groups.get(key) ?? []), record]);
  }
  const keys = [...groups.keys()].sort();
  return { by: options.by, target: options.target ?? null, groups: keys.map((key) => group(key, groups.get(key) ?? [])) };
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
    for (const category of CATEGORIES) {
      lines.push(`  ${category}: total ${String(item.tokens.total[category])}, median ${String(item.tokens.median[category])}`);
    }
  }
  if (report.groups.some((item) => item.cost_estimated)) lines.push("* includes the cost Claude Code reported where none was computed");
  return lines.join("\n") + "\n";
}
