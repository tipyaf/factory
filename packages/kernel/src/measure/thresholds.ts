import type { StepRecord } from "../story/steps.ts";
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
const SAMPLE_MIN = 10;
const SAMPLE_MAX = 30;
const DEVIATIONS = 4;

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const high = sorted[middle] ?? 0;
  return sorted.length % 2 === 1 ? high : ((sorted[middle - 1] ?? 0) + high) / 2;
}

function threshold(values: readonly number[]): number | null {
  if (values.length < SAMPLE_MIN) return null;
  const centre = median(values);
  const spread = median(values.map((value) => Math.abs(value - centre)));
  return centre + DEVIATIONS * Math.max(spread, centre / 2);
}

/** The thresholds of an agent and step: the median plus four deviations of its last 30 successful runs. Pure. */
export function runThresholds(history: readonly RunRecord[], agent: string, step: string): RunThresholds {
  const sample = history.filter((record) => record.agent === agent && record.step === step && record.status === "success").slice(-SAMPLE_MAX);
  const values = (metric: AlertMetric): number[] => sample.map((record) => record[metric]).filter((value): value is number => value !== null);
  return { duration_ms: threshold(values("duration_ms")), turns: threshold(values("turns")) };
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
