import type { StepRecord } from "../story/steps.ts";
import type { RateWindow } from "./claude-code-output.ts";
import type { RunRecord } from "./record.ts";

export type AlertMetric = "duration_ms" | "turns";

export interface RunThresholds {
  readonly duration_ms: number | null;
  readonly turns: number | null;
}

export interface RunAlert {
  readonly metric: AlertMetric;
  readonly value: number;
  readonly threshold: number;
}

const METRICS: readonly AlertMetric[] = ["duration_ms", "turns"];
export const SAMPLE_MIN = 10;
export const SAMPLE_MAX = 30;

export type AlertLevel = "immediate" | "digest";

/** The deviations above the median, and the share of the median that is the least deviation. */
const LEVELS: Readonly<Record<AlertLevel, { readonly deviations: number; readonly floor: number }>> = {
  immediate: { deviations: 4, floor: 1 / 2 },
  digest: { deviations: 2, floor: 1 / 4 },
};

export function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const high = sorted[middle] ?? 0;
  return sorted.length % 2 === 1 ? high : ((sorted[middle - 1] ?? 0) + high) / 2;
}

/** The level a value must pass to be alerted; `null` for a sample that is too small. Pure. */
export function alertThreshold(values: readonly number[], level: AlertLevel): number | null {
  if (values.length < SAMPLE_MIN) return null;
  const centre = median(values);
  const spread = median(values.map((value) => Math.abs(value - centre)));
  const { deviations, floor } = LEVELS[level];
  return centre + deviations * Math.max(spread, centre * floor);
}

const NEAR = 0.9;
const NEAR_SEVEN_DAY = 0.95;

/** Where a limit window stands at `now`; `unknown` once reset, or when not measured (REQ-072/S-2). Pure. */
export function windowState(window: RateWindow, now: string): "near" | "below" | "unknown" {
  const { utilization, resets_at } = window;
  if (utilization === null || resets_at === null || !(Date.parse(resets_at) > Date.parse(now))) return "unknown";
  return utilization >= (window.window === "seven_day" ? NEAR_SEVEN_DAY : NEAR) ? "near" : "below";
}

/** The thresholds of an agent and step: the median plus four deviations of its last 30 successful runs. Pure. */
export function runThresholds(history: readonly RunRecord[], agent: string, step: string): RunThresholds {
  const sample = history.filter((record) => record.agent === agent && record.step === step && record.status === "success").slice(-SAMPLE_MAX);
  const values = (metric: AlertMetric): number[] => sample.map((record) => record[metric]).filter((value): value is number => value !== null);
  return { duration_ms: alertThreshold(values("duration_ms"), "immediate"), turns: alertThreshold(values("turns"), "immediate") };
}

/** The alerts of a run: each measure past its threshold that has no alert yet for the run's target and step. Pure. */
export function runAlerts(input: { readonly history: readonly RunRecord[]; readonly run: RunRecord; readonly steps: readonly StepRecord[] }): RunAlert[] {
  const { history, run, steps } = input;
  const thresholds = runThresholds(history, run.agent, run.step);
  const alerts: RunAlert[] = [];
  for (const metric of METRICS) {
    const limit = thresholds[metric];
    const value = run[metric];
    if (limit === null || value === null || value <= limit) continue;
    const raised = steps.some((record) => record.step === "alert" && record.target === run.target && record.run_step === run.step && record.metric === metric);
    if (!raised) alerts.push({ metric, value, threshold: limit });
  }
  return alerts;
}
