import { describe, expect, it } from "vitest";
import type { Tokens } from "../../../src/measure/claude-code-output.ts";
import type { PriceTable } from "../../../src/measure/pricing.ts";
import type { RunRecord } from "../../../src/measure/record.ts";
import { CONTEXT_BOUNDS, DEFAULT_CONTEXT, type ContextConfig } from "../../../src/story/context-config.ts";
import { tuneContext } from "../../../src/story/context-tune.ts";
import type { StepRecord } from "../../../src/story/steps.ts";

interface Alert {
  readonly alert: string;
  readonly detail: string;
}

interface TuneView {
  readonly before: ContextConfig;
  readonly after: ContextConfig;
  readonly reasons: readonly string[];
  readonly alerts: readonly Alert[];
}

interface TuneInput {
  readonly config: ContextConfig;
  readonly clamped?: readonly string[];
  readonly runs: readonly RunRecord[];
  readonly steps?: readonly StepRecord[];
  readonly lastTunedAt?: string | null;
}

// cache_read 0.8, cache_write_5m 1 and cache_write_1h 11 USD per million: the series [8000, 85000, 85000] saves
// 75000 tokens at 0.8 (0.06) for a 10000-token restart, 0.01 at 5m (net +0.05) and 0.11 at 1h (net -0.05).
const TABLES: readonly PriceTable[] = [{ month: "2026-12", models: { m: { input: 3, cache_write_5m: 1, cache_write_1h: 11, cache_read: 0.8, output: 0 } } }];
const PAYING = [8000, 85000, 85000];

function tune(input: TuneInput): TuneView {
  const result: unknown = tuneContext({ clamped: [], steps: [], lastTunedAt: null, tables: TABLES, ...input });
  return result as TuneView;
}

function atOf(i: number): string {
  return new Date(Date.UTC(2026, 11, 7, 10, 0, 0) + i * 60_000).toISOString();
}

function tokens(partial: Partial<Tokens>): Tokens {
  return { input: 1000, cache_write_5m: 0, cache_write_1h: 0, cache_read: 1000, output: 0, ...partial };
}

interface RunOptions {
  readonly series?: readonly number[];
  readonly ttl1h?: boolean;
  readonly stopped?: boolean;
}

function run(i: number, peak: number, options: RunOptions = {}): RunRecord {
  const series = options.series ?? [Math.min(8000, peak), peak];
  const used = tokens(options.ttl1h === true ? { cache_write_1h: 1000 } : {});
  return {
    run_id: `run-20261207T100000000Z-${String(i).padStart(4, "0")}`,
    at: atOf(i),
    level: "L0",
    target: "REQ-010/S-1",
    step: "green",
    agent: "developer",
    attempt: 1,
    engine: "claude-code",
    engine_version: "2.1.307",
    models: { m: used },
    tokens: used,
    duration_ms: 1000,
    turns: series.length,
    cost_reported: null,
    cost_computed: null,
    status: "success",
    raw_ref: ".factory/state/raw/a.jsonl",
    context: { window: 200000, turns: series.length, peak, peak_turn: series.length, drops: 0, compact_events: 0, series, series_step: 1, ...(options.stopped === true ? { stopped: true } : {}) },
  };
}

/** `count` runs from index `from`, `special(i)` giving the runs that differ from a low one (peak 20000). */
function history(count: number, special: (i: number) => RunRecord | undefined = () => undefined, from = 0): RunRecord[] {
  return Array.from({ length: count }, (_, k) => special(from + k) ?? run(from + k, 20000));
}

function restart(runId: string, i: number): StepRecord {
  return { at: atOf(i), level: "L0", target: "REQ-010/S-1", step: "context_restart", agent: "developer", agent_step: "green", run_id: runId };
}

function exhausted(i: number): StepRecord {
  return { at: atOf(i), level: "L0", target: "factory", step: "context_alert", alert: "restarts_exhausted", detail: "developer green" };
}

function alertNames(view: TuneView): string[] {
  return view.alerts.map((item: Alert) => item.alert);
}

describe("REQ-035/S-7 tuneContext", () => {
  it("REQ-035/S-7/AC-1 19 runs change nothing: not enough data 19 of 20", () => {
    const view = tune({ config: DEFAULT_CONTEXT, runs: history(19) });
    expect(view.before).toEqual(DEFAULT_CONTEXT);
    expect(view.after).toEqual(view.before);
    expect(view.alerts).toEqual([]);
    expect(view.reasons).toEqual(["not enough data: 19 of 20"]);
  });

  it("REQ-035/S-7/AC-1 40 runs of which 15 after the last tuning change nothing: not enough data 15 of 20", () => {
    const view = tune({ config: DEFAULT_CONTEXT, runs: history(40), lastTunedAt: atOf(24) });
    expect(view.after).toEqual(view.before);
    expect(view.alerts).toEqual([]);
    expect(view.reasons).toEqual(["not enough data: 15 of 20"]);
  });

  it("REQ-035/S-7/AC-1 20 runs are enough data", () => {
    const view = tune({ config: DEFAULT_CONTEXT, runs: history(20) });
    expect(view.reasons.join("\n")).not.toContain("not enough data");
  });

  it("REQ-035/S-7/AC-2 6 paying runs of 30 recommend enforce and switch nothing on", () => {
    const config: ContextConfig = { ...DEFAULT_CONTEXT, watch: 50 };
    const view = tune({ config, runs: history(30, (i) => (i < 6 ? run(i, 85000, { series: PAYING }) : undefined)) });
    expect(alertNames(view)).toEqual(["enforce_recommended"]);
    const detail = view.alerts[0]?.detail ?? "";
    expect(detail).toMatch(/(^|[^\d.])6([^\d.]|$)/);
    expect(detail).toMatch(/(^|[^\d.])0\.3([^\d]|$)/);
    expect(view.after).toEqual(view.before);
    expect(view.after.mode).toBe("measure");
  });

  it("REQ-035/S-7/AC-2 too few paying runs, a negative net or too many runs recommend nothing", () => {
    const config: ContextConfig = { ...DEFAULT_CONTEXT, watch: 50 };
    const rows: { name: string; runs: RunRecord[] }[] = [
      { name: "4 paying runs", runs: history(30, (i) => (i < 4 ? run(i, 85000, { series: PAYING }) : undefined)) },
      { name: "6 runs, net -0.10", runs: history(30, (i) => (i < 2 ? run(i, 85000, { series: PAYING }) : i < 6 ? run(i, 85000, { series: PAYING, ttl1h: true }) : undefined)) },
      { name: "7 paying runs (23 %)", runs: history(30, (i) => (i < 7 ? run(i, 85000, { series: PAYING }) : undefined)) },
    ];
    for (const row of rows) {
      const view = tune({ config, runs: row.runs });
      expect(view.alerts, row.name).toEqual([]);
      expect(view.after.mode, row.name).toBe("measure");
    }
  });

  it("REQ-035/S-7/AC-3 7 restarts of 30 runs put enforce back to measure with an alert", () => {
    const config: ContextConfig = { ...DEFAULT_CONTEXT, mode: "enforce" };
    const runs = history(30, (i) => (i < 3 ? run(i, 60000) : undefined));
    const steps = runs.slice(0, 7).map((item: RunRecord, k: number) => restart(item.run_id, k));
    const view = tune({ config, runs, steps });
    expect(view.after).toEqual({ ...config, mode: "measure" });
    expect(alertNames(view)).toEqual(["restarts_too_frequent"]);
  });

  it("REQ-035/S-7/AC-3 5 restarts and 3 restarts_exhausted alerts put enforce back to measure with an alert", () => {
    const config: ContextConfig = { ...DEFAULT_CONTEXT, mode: "enforce" };
    const runs = history(30, (i) => (i < 3 ? run(i, 60000) : undefined));
    const steps = [...runs.slice(0, 5).map((item: RunRecord, k: number) => restart(item.run_id, k)), exhausted(0), exhausted(10), exhausted(20)];
    const view = tune({ config, runs, steps });
    expect(view.after).toEqual({ ...config, mode: "measure" });
    expect(alertNames(view)).toEqual(["restarts_too_frequent"]);
  });

  it("REQ-035/S-7/AC-3 4 restarts and 2 restarts_exhausted alerts keep enforce and give no alert", () => {
    const config: ContextConfig = { ...DEFAULT_CONTEXT, mode: "enforce" };
    const runs = history(30, (i) => (i < 3 ? run(i, 60000) : undefined));
    const steps = [...runs.slice(0, 4).map((item: RunRecord, k: number) => restart(item.run_id, k)), exhausted(0), exhausted(10)];
    const view = tune({ config, runs, steps });
    expect(view.after).toEqual(config);
    expect(view.alerts).toEqual([]);
  });

  it("REQ-035/S-7/AC-4 a noisy watch band moves up one step, not past 50", () => {
    const runs = history(50, (i) => (i < 10 ? run(i, 80000) : undefined));
    const up = tune({ config: DEFAULT_CONTEXT, runs });
    expect(up.after).toEqual({ ...DEFAULT_CONTEXT, watch: 40 });
    expect(up.alerts).toEqual([]);
    const top = tune({ config: { ...DEFAULT_CONTEXT, watch: 50 }, runs });
    expect(top.after.watch).toBe(50);
    expect(top.after.working_window).toBe(150000);
    expect(top.reasons.join("\n")).toContain("at the bound");
    expect(top.alerts).toEqual([]);
  });

  it("REQ-035/S-7/AC-4 a silent watch band moves down one step, not past 30, and a few crossings move nothing", () => {
    const rows: { name: string; watch: number; runs: RunRecord[]; expected: number; atBound: boolean }[] = [
      { name: "35, none of 50", watch: 35, runs: history(50), expected: 30, atBound: false },
      { name: "30, none of 50", watch: 30, runs: history(50), expected: 30, atBound: true },
      { name: "35, 3 of 50", watch: 35, runs: history(50, (i) => (i < 3 ? run(i, 80000) : undefined)), expected: 35, atBound: false },
    ];
    for (const row of rows) {
      const view = tune({ config: { ...DEFAULT_CONTEXT, watch: row.watch }, runs: row.runs });
      expect(view.after, row.name).toEqual({ ...DEFAULT_CONTEXT, watch: row.expected });
      expect(view.alerts, row.name).toEqual([]);
      if (row.atBound) expect(view.reasons.join("\n"), row.name).toContain("at the bound");
    }
  });

  it("REQ-035/S-7/AC-4 runs reaching the hard limit alert window_too_small and leave the window", () => {
    const runs = history(50, (i) => (i < 2 ? run(i, 95000) : i < 10 ? run(i, 80000) : undefined));
    const view = tune({ config: DEFAULT_CONTEXT, runs });
    expect(view.after).toEqual({ ...DEFAULT_CONTEXT, watch: 40 });
    expect(view.after.working_window).toBe(150000);
    expect(alertNames(view)).toEqual(["window_too_small"]);
    expect(view.alerts[0]?.detail ?? "").toContain("150000");
  });

  it("REQ-035/S-7/AC-5 the handoff and hard thresholds never move, with handoff 50 and 55", () => {
    const runs = history(30, (i) => (i < 6 ? run(i, 85000, { series: PAYING, ttl1h: true }) : undefined));
    for (const handoff of [50, 55]) {
      const config: ContextConfig = { ...DEFAULT_CONTEXT, handoff };
      const view = tune({ config, runs });
      expect(view.after.handoff).toBe(handoff);
      expect(view.after.hard).toBe(config.hard);
      expect(view.after.working_window).toBe(config.working_window);
      expect(view.after.max_restarts).toBe(config.max_restarts);
    }
  });

  it("REQ-035/S-7/AC-5 200 generated histories never widen a bound nor switch enforce on", () => {
    let seed = 0x5eed0035;
    const random = (): number => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const between = (min: number, max: number): number => min + Math.floor(random() * (max - min + 1));
    for (let index = 0; index < 200; index += 1) {
      const config: ContextConfig = {
        mode: random() < 0.5 ? "measure" : "enforce",
        working_window: between(4, 16) * 25000,
        watch: between(30, 50),
        handoff: between(50, 55),
        hard: 60,
        max_restarts: between(0, 3),
      };
      const count = between(0, 70);
      const runs = Array.from({ length: count }, (_, i) => {
        const peak = between(1000, Math.round(config.working_window * 0.7));
        const first = Math.min(peak, between(1000, 20000));
        return run(i, peak, { series: [first, peak, peak], ttl1h: random() < 0.3, stopped: random() < 0.1 });
      });
      const steps: StepRecord[] = [];
      for (const item of runs) if (random() < 0.25) steps.push(restart(item.run_id, Number(item.run_id.slice(-4))));
      for (let k = between(0, 4); k > 0; k -= 1) steps.push(exhausted(between(0, 70)));
      const lastTunedAt = random() < 0.3 ? atOf(between(0, 40)) : null;
      const view = tune({ config, runs, steps, lastTunedAt });
      const label = `history ${String(index)}`;
      expect(view.before, label).toEqual(config);
      expect({ ...view.after, mode: config.mode, watch: config.watch }, label).toEqual(config);
      for (const key of ["watch", "handoff", "hard", "working_window", "max_restarts"] as const) {
        expect(view.after[key], `${label} ${key}`).toBeGreaterThanOrEqual(CONTEXT_BOUNDS[key].min);
        expect(view.after[key], `${label} ${key}`).toBeLessThanOrEqual(CONTEXT_BOUNDS[key].max);
      }
      if (view.after.mode === "enforce") expect(config.mode, label).toBe("enforce");
    }
  });
});
