import { estimateRestart, HANDOFF_ALLOWANCE, mainPrices, writeTtlOf } from "../measure/context-report.ts";
import type { PriceTable } from "../measure/pricing.ts";
import type { RunRecord } from "../measure/record.ts";
import { CONTEXT_BOUNDS, type ContextConfig } from "./context-config.ts";
import type { StepRecord } from "./steps.ts";

export interface TuneAlert {
  readonly alert: string;
  readonly detail: string;
}

export interface TuneInput {
  readonly config: ContextConfig;
  readonly clamped: readonly string[];
  readonly runs: readonly RunRecord[];
  readonly steps: readonly StepRecord[];
  readonly lastTunedAt: string | null;
  readonly tables: readonly PriceTable[];
}

export interface TuneResult {
  readonly before: ContextConfig;
  readonly after: ContextConfig;
  readonly reasons: readonly string[];
  readonly alerts: readonly TuneAlert[];
}

const SAMPLE_SIZE = 50;
const MIN_RUNS = 20;
const WATCH_STEP = 5;

function round(value: number, decimals: number): number {
  const scale = 10 ** decimals;
  return Math.round(value * scale) / scale;
}

function percent(count: number, total: number): number {
  return round((count / total) * 100, 1);
}

interface Sample {
  readonly runs: readonly RunRecord[];
  readonly peaks: readonly number[];
}

function sampleOf(runs: readonly RunRecord[], lastTunedAt: string | null): Sample {
  const eligible = runs.filter((item) => item.context !== undefined && (lastTunedAt === null || item.at > lastTunedAt));
  const last = eligible.slice(-SAMPLE_SIZE);
  return { runs: last, peaks: last.map((item) => item.context?.peak ?? 0) };
}

function enforceRecommended(input: TuneInput, sample: Sample): TuneAlert | undefined {
  const { config } = input;
  if (config.mode !== "measure") return undefined;
  const handoffLimit = (config.handoff * config.working_window) / 100;
  let k = 0;
  let net = 0;
  for (const item of sample.runs) {
    const context = item.context;
    if (context === undefined || context.stopped === true) continue;
    const prices = mainPrices(item, input.tables);
    if (prices === undefined) continue;
    const estimate = estimateRestart({ series: context.series, step: context.series_step, handoffLimit, prices, writeTtl: writeTtlOf(item.tokens), allowance: HANDOFF_ALLOWANCE });
    if (estimate === null) continue;
    k += 1;
    net += estimate.net;
  }
  const total = round(net, 4);
  if (k < 5 || k * 5 > sample.runs.length || total <= 0) return undefined;
  return { alert: "enforce_recommended", detail: `${String(k)} of ${String(sample.runs.length)} runs would have paid by restarting, net ${String(total)} USD; switch enforce on in project.yaml` };
}

function restartsTooFrequent(input: TuneInput, sample: Sample): { readonly reason: string; readonly alert: TuneAlert } | undefined {
  if (input.config.mode !== "enforce") return undefined;
  const n = sample.runs.length;
  const ids = new Set(sample.runs.map((item) => item.run_id));
  const first = sample.runs[0]?.at ?? "";
  const restarts = input.steps.filter((item) => item.step === "context_restart" && item.run_id !== undefined && ids.has(item.run_id)).length;
  const exhausted = input.steps.filter((item) => item.step === "context_alert" && item.alert === "restarts_exhausted" && item.at >= first).length;
  if (restarts * 5 <= n && exhausted < 3) return undefined;
  const detail = `${String(restarts)} restarts in ${String(n)} runs (${String(percent(restarts, n))} %), ${String(exhausted)} restarts_exhausted alerts`;
  return { reason: `mode enforce back to measure: ${detail}`, alert: { alert: "restarts_too_frequent", detail } };
}

function windowTooSmall(input: TuneInput, sample: Sample): TuneAlert | undefined {
  const n = sample.runs.length;
  const limit = (input.config.hard * input.config.working_window) / 100;
  const count = sample.peaks.filter((peak) => peak >= limit).length;
  if (count * 100 < 3 * n) return undefined;
  return { alert: "window_too_small", detail: `${String(percent(count, n))} % of ${String(n)} runs reach the hard limit (${String(limit)} tokens); working_window is ${String(input.config.working_window)}, raise it in project.yaml` };
}

function watchMove(input: TuneInput, sample: Sample): { readonly watch: number | undefined; readonly reason: string } | undefined {
  const { config } = input;
  const n = sample.runs.length;
  const limit = (config.watch * config.working_window) / 100;
  const count = sample.peaks.filter((peak) => peak >= limit).length;
  let target: number;
  let why: string;
  if (count * 5 >= n) {
    target = config.watch + WATCH_STEP;
    why = `the watch band is too noisy: ${String(count)} of ${String(n)} runs (${String(percent(count, n))} %) reach ${String(limit)} tokens`;
  } else if (count === 0 && n === SAMPLE_SIZE) {
    target = config.watch - WATCH_STEP;
    why = `the watch band is silent: none of ${String(n)} runs reaches ${String(limit)} tokens`;
  } else return undefined;
  const { min, max } = CONTEXT_BOUNDS.watch;
  if (target < min || target > max) return { watch: undefined, reason: `watch stays ${String(config.watch)} at the bound (${String(min)} to ${String(max)}): ${why}` };
  return { watch: target, reason: `watch ${String(config.watch)} to ${String(target)}: ${why}` };
}

/** Tunes the context configuration within its bounds, from the recent runs (ADR-0069). Pure. */
export function tuneContext(input: TuneInput): TuneResult {
  const { config } = input;
  const reasons: string[] = [];
  const alerts: TuneAlert[] = [];
  let after = config;
  const sample = sampleOf(input.runs, input.lastTunedAt);
  const n = sample.runs.length;
  if (n < MIN_RUNS) {
    reasons.push(`not enough data: ${String(n)} of ${String(MIN_RUNS)}`);
  } else {
    const recommended = enforceRecommended(input, sample);
    if (recommended !== undefined) alerts.push(recommended);
    const frequent = restartsTooFrequent(input, sample);
    if (frequent !== undefined) {
      after = { ...after, mode: "measure" };
      reasons.push(frequent.reason);
      alerts.push(frequent.alert);
    }
    const small = windowTooSmall(input, sample);
    if (small !== undefined) alerts.push(small);
    const move = watchMove(input, sample);
    if (move !== undefined) {
      if (move.watch !== undefined) after = { ...after, watch: move.watch };
      reasons.push(move.reason);
    }
  }
  if (input.clamped.length > 0) alerts.push({ alert: "out_of_bounds", detail: input.clamped.join("; ") });
  return { before: config, after, reasons, alerts };
}
