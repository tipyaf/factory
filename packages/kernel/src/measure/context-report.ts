import type { Tokens } from "./claude-code-output.ts";
import { pickTable, priceRun, type PriceTable, type Prices } from "./pricing.ts";
import type { RunRecord } from "./record.ts";
import { bandOf, type ContextConfig } from "../story/context-config.ts";
import type { StepRecord } from "../story/steps.ts";

export type ContextBy = "agent" | "step" | "request" | "target";

export interface Percentiles {
  readonly p50: number | null;
  readonly p90: number | null;
  readonly p99: number | null;
  readonly max: number | null;
}

export interface RestartEstimate {
  readonly saving: number;
  readonly overhead: number;
  readonly net: number;
}

export interface ContextGroup {
  readonly key: string;
  readonly runs: number;
  readonly withContext: number;
  readonly peak: Percentiles;
  readonly peak_pct: Percentiles;
  readonly crossed: { readonly watch: number; readonly handoff: number; readonly hard: number };
  readonly compactions: { readonly drops: number; readonly events: number };
  readonly stopped: number;
  readonly restarts: number;
  readonly cost: number;
  readonly tokenCost: number;
  readonly cacheReadCost: number;
  readonly cacheReadShare: number | null;
  readonly estimate: (RestartEstimate & { readonly runs: number }) | null;
}

export interface ContextReport {
  readonly by: ContextBy;
  readonly target: string | null;
  readonly groups: readonly ContextGroup[];
}

export interface ContextReportInput {
  readonly runs: readonly RunRecord[];
  readonly steps: readonly StepRecord[];
  readonly config: ContextConfig;
  readonly tables: readonly PriceTable[];
  readonly target?: string;
}

export const HANDOFF_ALLOWANCE = 2000;

function round(value: number, decimals: number): number {
  const scale = 10 ** decimals;
  return Math.round(value * scale) / scale;
}

/** Nearest rank: the value at index `ceil(p * n) - 1` of the sorted values; null for none. Pure. */
export function percentile(values: readonly number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)] ?? null;
}

/** The cache write duration that dominates the tokens; five minutes on a tie. Pure. */
export function writeTtlOf(tokens: Tokens): "5m" | "1h" {
  return tokens.cache_write_1h > tokens.cache_write_5m ? "1h" : "5m";
}

export interface EstimateInput {
  readonly series: readonly number[];
  readonly step: number;
  readonly handoffLimit: number;
  readonly prices: Prices;
  readonly writeTtl: "5m" | "1h";
  readonly allowance: number;
}

/** What a restart at the handoff limit would have saved, in USD; null when there is nothing to save. Pure. */
export function estimateRestart(input: EstimateInput): RestartEstimate | null {
  const { series, step, prices } = input;
  const crossing = series.findIndex((size) => size >= input.handoffLimit);
  if (crossing < 0 || crossing === series.length - 1) return null;
  const base = (series[0] ?? 0) + input.allowance;
  const saved = Math.max(0, (series[crossing] ?? 0) - base);
  const saving = round(((series.length - 1 - crossing) * step * saved * prices.cache_read) / 1_000_000, 4);
  const writePrice = input.writeTtl === "1h" ? prices.cache_write_1h : prices.cache_write_5m;
  const overhead = round((base * writePrice) / 1_000_000, 4);
  return { saving, overhead, net: round(saving - overhead, 4) };
}

function selected(target: string, wanted: string | undefined): boolean {
  return wanted === undefined || target === wanted || target.startsWith(`${wanted}/`);
}

function requestOf(target: string): string {
  return target.split("/")[0] ?? target;
}

function runKey(record: RunRecord, by: ContextBy): string {
  if (by === "agent") return record.agent;
  if (by === "step") return record.step;
  if (by === "request") return requestOf(record.target);
  return record.target;
}

function stepKey(step: StepRecord, by: ContextBy): string {
  if (by === "agent") return step.agent ?? "";
  if (by === "step") return step.agent_step ?? "";
  if (by === "request") return requestOf(step.target);
  return step.target;
}

function size(tokens: Tokens): number {
  return tokens.input + tokens.cache_write_5m + tokens.cache_write_1h + tokens.cache_read + tokens.output;
}

/** The prices of the model with the most tokens in the record; the smaller ID on a tie. */
export function mainPrices(record: RunRecord, tables: readonly PriceTable[]): Prices | undefined {
  const table = pickTable(tables, record.at);
  if (table === undefined) return undefined;
  const models = Object.entries(record.models).sort(([a, x], [b, y]) => size(y) - size(x) || (a < b ? -1 : a > b ? 1 : 0));
  const main = models[0];
  return main === undefined ? undefined : table.models[main[0]];
}

function percentiles(values: readonly number[]): Percentiles {
  return { p50: percentile(values, 0.5), p90: percentile(values, 0.9), p99: percentile(values, 0.99), max: percentile(values, 1) };
}

function pct(value: number | null, window: number): number | null {
  return value === null ? null : round((value / window) * 100, 1);
}

function cacheReadCostOf(record: RunRecord, tables: readonly PriceTable[]): number {
  const table = pickTable(tables, record.at);
  if (table === undefined) return 0;
  let micros = 0;
  for (const [model, tokens] of Object.entries(record.models)) micros += tokens.cache_read * (table.models[model]?.cache_read ?? 0);
  return micros / 1_000_000;
}

function estimateOf(runs: readonly RunRecord[], input: ContextReportInput): ContextGroup["estimate"] {
  const handoffLimit = (input.config.handoff * input.config.working_window) / 100;
  const found: RestartEstimate[] = [];
  for (const record of runs) {
    if (record.context === undefined || record.context.stopped === true) continue;
    const prices = mainPrices(record, input.tables);
    if (prices === undefined) continue;
    const estimate = estimateRestart({ series: record.context.series, step: record.context.series_step, handoffLimit, prices, writeTtl: writeTtlOf(record.tokens), allowance: HANDOFF_ALLOWANCE });
    if (estimate !== null) found.push(estimate);
  }
  if (found.length === 0) return null;
  const sum = (pick: (item: RestartEstimate) => number): number => round(found.reduce((total, item) => total + pick(item), 0), 4);
  return { runs: found.length, saving: sum((item) => item.saving), overhead: sum((item) => item.overhead), net: sum((item) => item.net) };
}

function groupOf(key: string, runs: readonly RunRecord[], restarts: number, input: ContextReportInput): ContextGroup {
  const withContext = runs.flatMap((record) => (record.context === undefined ? [] : [record.context]));
  const peaks = withContext.map((item) => item.peak);
  const peak = percentiles(peaks);
  const { config } = input;
  const crossedAt = (band: "watch" | "handoff" | "hard"): number => {
    const rank = { ok: 0, watch: 1, handoff: 2, hard: 3 };
    return peaks.filter((value) => rank[bandOf(value, config)] >= rank[band]).length;
  };
  let tokenCost = 0;
  let cacheReadCost = 0;
  for (const record of runs) {
    const price = priceRun(record.models, record.at, input.tables).cost;
    if (price === null) continue;
    tokenCost += price;
    cacheReadCost += cacheReadCostOf(record, input.tables);
  }
  const costs = runs.map((record) => record.cost_computed ?? record.cost_reported ?? 0);
  return {
    key,
    runs: runs.length,
    withContext: withContext.length,
    peak,
    peak_pct: { p50: pct(peak.p50, config.working_window), p90: pct(peak.p90, config.working_window), p99: pct(peak.p99, config.working_window), max: pct(peak.max, config.working_window) },
    crossed: { watch: crossedAt("watch"), handoff: crossedAt("handoff"), hard: crossedAt("hard") },
    compactions: { drops: withContext.reduce((sum, item) => sum + item.drops, 0), events: withContext.reduce((sum, item) => sum + item.compact_events, 0) },
    stopped: withContext.filter((item) => item.stopped === true).length,
    restarts,
    cost: round(costs.reduce((sum, cost) => sum + cost, 0), 6),
    tokenCost: round(tokenCost, 6),
    cacheReadCost: round(cacheReadCost, 6),
    cacheReadShare: tokenCost === 0 ? null : cacheReadCost / tokenCost,
    estimate: estimateOf(runs, input),
  };
}

/** Groups the run records and their context figures, with the restart estimates. Pure. */
export function buildContextReport(input: ContextReportInput, by: ContextBy): ContextReport {
  const groups = new Map<string, RunRecord[]>();
  for (const record of input.runs) {
    if (!selected(record.target, input.target)) continue;
    const key = runKey(record, by);
    groups.set(key, [...(groups.get(key) ?? []), record]);
  }
  const restarts = new Map<string, number>();
  for (const step of input.steps) {
    if (step.step !== "context_restart" || !selected(step.target, input.target)) continue;
    const key = stepKey(step, by);
    restarts.set(key, (restarts.get(key) ?? 0) + 1);
  }
  const keys = [...groups.keys()].sort();
  return { by, target: input.target ?? null, groups: keys.map((key) => groupOf(key, groups.get(key) ?? [], restarts.get(key) ?? 0, input)) };
}
