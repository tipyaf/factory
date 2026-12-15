import { describe, expect, it } from "vitest";
import type { Tokens } from "../../../src/measure/claude-code-output.ts";
import { buildContextReport, estimateRestart, percentile, writeTtlOf } from "../../../src/measure/context-report.ts";
import type { PriceTable, Prices } from "../../../src/measure/pricing.ts";
import type { RunContext, RunRecord } from "../../../src/measure/record.ts";
import { DEFAULT_CONTEXT, type ContextConfig } from "../../../src/story/context-config.ts";
import type { StepRecord } from "../../../src/story/steps.ts";

interface Percentiles {
  readonly p50: number | null;
  readonly p90: number | null;
  readonly p99: number | null;
  readonly max: number | null;
}

interface GroupView {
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
  readonly estimate: { readonly runs: number; readonly saving: number; readonly overhead: number; readonly net: number } | null;
}

interface ReportInput {
  readonly runs: readonly RunRecord[];
  readonly steps: readonly StepRecord[];
  readonly config: ContextConfig;
  readonly tables: readonly PriceTable[];
  readonly target?: string;
}

type By = "agent" | "step" | "request" | "target";

function groupsOf(input: ReportInput, by: By): readonly GroupView[] {
  return (buildContextReport(input, by) as unknown as { groups: readonly GroupView[] }).groups;
}

function group(groups: readonly GroupView[], key: string): GroupView | undefined {
  return groups.find((item: GroupView) => item.key === key);
}

function tokens(partial: Partial<Tokens>): Tokens {
  return { input: 0, cache_write_5m: 0, cache_write_1h: 0, cache_read: 0, output: 0, ...partial };
}

function context(partial: Partial<RunContext>): RunContext {
  return { window: 200000, turns: 1, peak: 0, peak_turn: 1, drops: 0, compact_events: 0, series: [], series_step: 1, ...partial };
}

function run(partial: Partial<RunRecord>): RunRecord {
  return {
    run_id: "run-20261207T100000000Z-0000",
    at: "2026-12-07T10:00:00.000Z",
    level: "L0",
    target: "REQ-010/S-1",
    step: "green",
    agent: "developer",
    attempt: 1,
    engine: "claude-code",
    engine_version: "2.1.307",
    models: {},
    tokens: tokens({}),
    duration_ms: 1000,
    turns: 1,
    cost_reported: null,
    cost_computed: null,
    status: "success",
    raw_ref: ".factory/state/raw/a.jsonl",
    ...partial,
  };
}

function restart(agent: string, agentStep: string, target: string): StepRecord {
  return { at: "2026-12-07T10:00:00.000Z", level: "L0", target, step: "context_restart", agent, agent_step: agentStep };
}

const PRICES: Prices = { input: 3, cache_write_5m: 2, cache_write_1h: 4, cache_read: 1, output: 0 };
const TABLES: readonly PriceTable[] = [{ month: "2026-12", models: { m: PRICES } }];

describe("REQ-035/S-6 the context report, pure parts", () => {
  it("REQ-035/S-6/AC-1 percentiles are nearest rank", () => {
    const shuffled = [70, 10, 100, 40, 90, 20, 60, 30, 80, 50];
    expect([percentile(shuffled, 0.5), percentile(shuffled, 0.9), percentile(shuffled, 0.99)]).toEqual([50, 90, 100]);
    expect([percentile([7], 0.5), percentile([7], 0.9), percentile([7], 0.99)]).toEqual([7, 7, 7]);
  });

  it("REQ-035/S-6/AC-1 no value has no percentile", () => {
    expect([percentile([], 0.5), percentile([], 0.9), percentile([], 0.99)]).toEqual([null, null, null]);
  });

  const estimatePrices: Prices = { input: 3, cache_write_5m: 5, cache_write_1h: 8, cache_read: 0.2, output: 15 };
  const estimate = (series: readonly number[], step: number, writeTtl: "5m" | "1h"): unknown =>
    estimateRestart({ series, step, handoffLimit: 82500, prices: estimatePrices, writeTtl, allowance: 2000 });

  it("REQ-035/S-6/AC-2 the estimate follows the formula, per entry and per step", () => {
    expect(estimate([30000, 60000, 90000, 100000, 110000], 1, "5m")).toEqual({ saving: 0.0232, overhead: 0.16, net: -0.1368 });
    expect(estimate([30000, 90000, 100000, 120000], 10, "5m")).toEqual({ saving: 0.232, overhead: 0.16, net: 0.072 });
  });

  it("REQ-035/S-6/AC-2 a crossing at the last entry, or none, has no estimate", () => {
    expect(estimate([30000, 60000, 90000], 1, "5m")).toBeNull();
    expect(estimate([30000, 60000], 1, "5m")).toBeNull();
  });

  it("REQ-035/S-6/AC-2 a one-hour cache write prices the overhead at the one-hour price", () => {
    expect(estimate([30000, 60000, 90000, 100000, 110000], 1, "1h")).toEqual({ saving: 0.0232, overhead: 0.256, net: -0.2328 });
  });

  it("REQ-035/S-6/AC-8 the cache write duration follows the larger of the two write counts", () => {
    expect(writeTtlOf(tokens({ cache_write_5m: 0, cache_write_1h: 10 }))).toBe("1h");
    expect(writeTtlOf(tokens({ cache_write_5m: 9, cache_write_1h: 1 }))).toBe("5m");
  });

  it("REQ-035/S-6/AC-8 equal write counts, or none, give five minutes", () => {
    expect(writeTtlOf(tokens({ cache_write_5m: 5, cache_write_1h: 5 }))).toBe("5m");
    expect(writeTtlOf(tokens({ cache_write_5m: 0, cache_write_1h: 0 }))).toBe("5m");
  });

  const fixture: readonly RunRecord[] = [
    run({ agent: "developer", step: "green", target: "REQ-020/S-1", context: context({ peak: 50000, series: [50000] }), cost_computed: 0.5, cost_reported: 1 }),
    run({ agent: "developer", step: "green", target: "REQ-020/S-2", cost_reported: 0.25 }),
    run({ agent: "reviewer", step: "review", target: "REQ-020/S-1", context: context({ peak: 70000, series: [70000] }) }),
    run({ agent: "reviewer", step: "review", target: "REQ-021/S-1", context: context({ peak: 30000, series: [30000] }), cost_computed: 0.5 }),
    run({ agent: "developer", step: "review", target: "REQ-021/S-1", cost_computed: 0.125 }),
  ];
  const fixtureSteps: readonly StepRecord[] = [restart("developer", "green", "REQ-020/S-1"), restart("developer", "green", "REQ-021/S-1")];
  const input: ReportInput = { runs: fixture, steps: fixtureSteps, config: DEFAULT_CONTEXT, tables: [] };
  const counts = (groups: readonly GroupView[]): unknown[] => groups.map((item: GroupView) => [item.key, item.runs, item.withContext, item.cost]);

  it("REQ-035/S-6/AC-3 groups by agent and by step, a record without context in runs only", () => {
    const byAgent = groupsOf(input, "agent");
    expect(counts(byAgent)).toEqual([
      ["developer", 3, 1, 0.875],
      ["reviewer", 2, 2, 0.5],
    ]);
    expect(group(byAgent, "developer")?.peak).toEqual({ p50: 50000, p90: 50000, p99: 50000, max: 50000 });
    expect(counts(groupsOf(input, "step"))).toEqual([
      ["green", 2, 1, 0.75],
      ["review", 3, 2, 0.625],
    ]);
  });

  it("REQ-035/S-6/AC-3 groups by request and by target", () => {
    expect(counts(groupsOf(input, "request"))).toEqual([
      ["REQ-020", 3, 2, 0.75],
      ["REQ-021", 2, 1, 0.625],
    ]);
    const byTarget = groupsOf(input, "target");
    expect(counts(byTarget)).toEqual([
      ["REQ-020/S-1", 2, 2, 0.5],
      ["REQ-020/S-2", 1, 0, 0.25],
      ["REQ-021/S-1", 2, 1, 0.625],
    ]);
    expect(group(byTarget, "REQ-020/S-2")?.peak.p50).toBeNull();
  });

  it("REQ-035/S-6/AC-3 a target keeps only its runs and steps", () => {
    const groups = groupsOf({ ...input, target: "REQ-020" }, "agent");
    expect(counts(groups)).toEqual([
      ["developer", 2, 1, 0.75],
      ["reviewer", 1, 1, 0],
    ]);
    expect(group(groups, "developer")?.restarts).toBe(1);
  });

  const peaks: readonly RunRecord[] = [
    run({ context: context({ peak: 40000, series: [40000] }) }),
    run({ context: context({ peak: 60000, series: [60000], drops: 1 }) }),
    run({ context: context({ peak: 85000, series: [85000] }) }),
    run({ context: context({ peak: 95000, series: [95000], compact_events: 1 }) }),
  ];

  it("REQ-035/S-6/AC-4 peaks, bands and compactions are those of the recorded series", () => {
    const developer = group(groupsOf({ runs: peaks, steps: [], config: DEFAULT_CONTEXT, tables: [] }, "agent"), "developer");
    expect(developer?.peak).toEqual({ p50: 60000, p90: 95000, p99: 95000, max: 95000 });
    expect(developer?.peak_pct).toEqual({ p50: 40, p90: 63.3, p99: 63.3, max: 63.3 });
    expect(developer?.crossed).toEqual({ watch: 3, handoff: 2, hard: 1 });
    expect(developer?.compactions).toEqual({ drops: 1, events: 1 });
  });

  it("REQ-035/S-6/AC-4 the bands follow the configuration given", () => {
    const developer = group(groupsOf({ runs: peaks, steps: [], config: { ...DEFAULT_CONTEXT, watch: 45 }, tables: [] }, "agent"), "developer");
    expect(developer?.crossed).toEqual({ watch: 2, handoff: 2, hard: 1 });
  });

  const spent = { m: tokens({ input: 1000000, cache_read: 1000000 }) };
  const restarted: readonly RunRecord[] = [
    run({ agent: "developer", step: "green", models: spent, tokens: spent.m, context: context({ peak: 100000, series: [30000, 90000, 100000] }) }),
    run({ agent: "developer", step: "green", models: spent, tokens: spent.m, context: context({ peak: 110000, series: [30000, 90000, 100000, 110000], stopped: true }) }),
    run({ agent: "developer", step: "green", models: spent, tokens: spent.m, context: context({ peak: 40000, series: [30000, 40000] }) }),
    run({ agent: "reviewer", step: "review", models: spent, tokens: spent.m }),
  ];
  const restartSteps: readonly StepRecord[] = [
    restart("developer", "green", "REQ-010/S-1"),
    restart("developer", "green", "REQ-010/S-1"),
    restart("reviewer", "review", "REQ-010/S-1"),
    { at: "2026-12-07T10:00:00.000Z", level: "L0", target: "REQ-010/S-1", step: "context_alert", agent: "developer", agent_step: "green" },
  ];

  it("REQ-035/S-6/AC-5 restarts, stopped runs, the cache-read share and the estimate without the stopped run", () => {
    const byAgent = groupsOf({ runs: restarted, steps: restartSteps, config: DEFAULT_CONTEXT, tables: TABLES }, "agent");
    const developer = group(byAgent, "developer");
    expect([developer?.restarts, developer?.stopped, group(byAgent, "reviewer")?.restarts]).toEqual([2, 1, 1]);
    expect(developer?.cacheReadShare).toBe(0.25);
    expect(developer?.estimate).toEqual({ runs: 1, saving: 0.058, overhead: 0.064, net: -0.006 });
    expect(group(byAgent, "reviewer")?.estimate).toBeNull();
    const byStep = groupsOf({ runs: restarted, steps: restartSteps, config: DEFAULT_CONTEXT, tables: TABLES }, "step");
    expect([group(byStep, "green")?.restarts, group(byStep, "review")?.restarts]).toEqual([2, 1]);
  });

  it("REQ-035/S-6/AC-5 with no pricing table, no share and no estimate", () => {
    const developer = group(groupsOf({ runs: restarted, steps: restartSteps, config: DEFAULT_CONTEXT, tables: [] }, "agent"), "developer");
    expect(developer?.tokenCost).toBe(0);
    expect(developer?.cacheReadShare).toBeNull();
    expect(developer?.estimate).toBeNull();
  });
});
