import { describe, expect, it } from "vitest";
import type { RunRecord } from "../../../src/measure/record.ts";
import * as thresholds from "../../../src/measure/thresholds.ts";
import { alertThreshold, runAlerts, runThresholds, windowState } from "../../../src/measure/thresholds.ts";

const TARGET = "REQ-010/S-1";

function run(partial: Partial<RunRecord>): RunRecord {
  return {
    run_id: "run-20261207T100000000Z-0000",
    at: "2026-12-07T10:00:00.000Z",
    level: "L0",
    target: TARGET,
    step: "green",
    agent: "developer",
    attempt: 1,
    engine: "claude-code",
    engine_version: "2.1.307",
    models: {},
    tokens: { input: 0, cache_write_5m: 0, cache_write_1h: 0, cache_read: 0, output: 0 },
    duration_ms: 1000,
    turns: 1,
    cost_reported: null,
    cost_computed: null,
    status: "success",
    raw_ref: ".factory/state/raw/a.jsonl",
    ...partial,
  };
}

const OUTLIER = { duration_ms: 900_000, turns: 90 };

/** AC-1's history: ten `developer`/`green` successes, and three outliers that must not count. */
const HISTORY: readonly RunRecord[] = [
  ...Array.from({ length: 10 }, (_, index) => run({ duration_ms: (index + 1) * 10_000, turns: index + 4 })),
  run({ ...OUTLIER, step: "review_fixed" }),
  run({ ...OUTLIER, status: "error" }),
  run({ ...OUTLIER, agent: "reviewer" }),
];

function alert(target: string, step: string, metric: "duration_ms" | "turns") {
  return {
    at: "2026-12-07T11:00:00.000Z",
    level: "L0",
    target,
    step: "alert" as const,
    run_id: "run-20261207T110000000Z-0000",
    run_step: step,
    metric,
    value: 1,
    threshold: 1,
  };
}

describe("REQ-025/S-1 run thresholds", () => {
  it("REQ-025/S-1/AC-1 the threshold is the median plus four deviations of the same agent and step", () => {
    expect(runThresholds(HISTORY, "developer", "green")).toEqual({ duration_ms: 165000, turns: 25.5 });
  });

  it("REQ-025/S-1/AC-2 nine values give no threshold", () => {
    const history = Array.from({ length: 9 }, (_, index) => run({ duration_ms: (index + 1) * 1000, turns: index + 1 }));
    expect(runThresholds(history, "developer", "green")).toEqual({ duration_ms: null, turns: null });
  });

  it("REQ-025/S-1/AC-2 only the last 30 records count and null values are dropped", () => {
    const history = [
      ...Array.from({ length: 31 }, () => run({ duration_ms: 1000, turns: null })),
      ...Array.from({ length: 30 }, () => run({ duration_ms: 10_000, turns: null })),
    ];
    expect(runThresholds(history, "developer", "green")).toEqual({ duration_ms: 30000, turns: null });
  });
});

describe("REQ-025/S-1 run alerts", () => {
  it("REQ-025/S-1/AC-3 a run strictly past a threshold is alerted", () => {
    expect(runAlerts({ history: HISTORY, run: run({ duration_ms: 165_000, turns: 26 }), steps: [] })).toEqual([{ metric: "turns", value: 26, threshold: 25.5 }]);
    expect(runAlerts({ history: HISTORY, run: run({ duration_ms: 165_001, turns: 25 }), steps: [] })).toEqual([
      { metric: "duration_ms", value: 165001, threshold: 165000 },
    ]);
  });

  it("REQ-025/S-1/AC-3 a run of a step without a threshold is not alerted", () => {
    expect(runAlerts({ history: HISTORY, run: run({ step: "red", duration_ms: 900_000, turns: 90 }), steps: [] })).toEqual([]);
  });

  it("REQ-025/S-1/AC-4 a cause already alerted is not alerted again", () => {
    const steps = [alert(TARGET, "green", "duration_ms"), alert(TARGET, "green", "turns")];
    expect(runAlerts({ history: HISTORY, run: run({ duration_ms: 165_001, turns: 25 }), steps })).toEqual([]);
  });

  it("REQ-025/S-1/AC-4 alerts of another step or target do not count", () => {
    const current = run({ duration_ms: 165_001, turns: 25 });
    const expected = [{ metric: "duration_ms", value: 165001, threshold: 165000 }];
    const otherStep = [alert(TARGET, "red", "duration_ms"), alert(TARGET, "red", "turns")];
    const otherTarget = [alert("REQ-010/S-2", "green", "duration_ms"), alert("REQ-010/S-2", "green", "turns")];
    expect(runAlerts({ history: HISTORY, run: current, steps: otherStep })).toEqual(expected);
    expect(runAlerts({ history: HISTORY, run: current, steps: otherTarget })).toEqual(expected);
  });
});

describe("REQ-072/S-2 the two alert levels", () => {
  it("REQ-072/S-2/AC-4 both levels come from one function, and the run thresholds stay", () => {
    expect(thresholds).toMatchObject({ SAMPLE_MIN: 10, SAMPLE_MAX: 30 });
    expect(thresholds).toHaveProperty("median");
    const { median } = thresholds as unknown as { readonly median: (values: readonly number[]) => number };
    const oneToTen = [10, 1, 9, 2, 8, 3, 7, 4, 6, 5];
    const hundreds = Array.from({ length: 10 }, () => 100);
    expect(median(oneToTen)).toBe(5.5);
    expect([alertThreshold(oneToTen, "immediate"), alertThreshold(oneToTen, "digest")]).toEqual([16.5, 10.5]);
    expect([alertThreshold(hundreds, "immediate"), alertThreshold(hundreds, "digest")]).toEqual([300, 150]);
    const nine = hundreds.slice(1);
    expect([alertThreshold(nine, "immediate"), alertThreshold(nine, "digest")]).toEqual([null, null]);
    const history = hundreds.map((turns) => run({ turns }));
    expect(runThresholds(history, "developer", "green").turns).toBe(300);
  });
});

describe("REQ-072/S-2 the rule of one window", () => {
  const NOW = "2026-12-07T10:00:00.000Z";
  const LATER = "2026-12-07T12:00:00.000Z";

  it("REQ-072/S-2/AC-5 a window is near, below or unknown", () => {
    const cases = [
      { window: "five_hour", utilization: 0.9, resets_at: LATER, state: "near" },
      { window: "five_hour", utilization: 0.5, resets_at: LATER, state: "below" },
      { window: "seven_day", utilization: 0.9, resets_at: LATER, state: "below" },
      { window: "seven_day", utilization: 0.95, resets_at: LATER, state: "near" },
      { window: "five_hour", utilization: 0.99, resets_at: "2026-12-07T09:00:00.000Z", state: "unknown" },
      { window: "five_hour", utilization: 0.4, resets_at: null, state: "unknown" },
      { window: "five_hour", utilization: null, resets_at: LATER, state: "unknown" },
    ];
    for (const { state, ...window } of cases) expect(windowState(window, NOW), JSON.stringify(window)).toBe(state);
  });

  it("REQ-072/S-2/AC-5 a reset at this very moment is not after now", () => {
    expect(windowState({ window: "five_hour", utilization: 0.99, resets_at: NOW }, NOW)).toBe("unknown");
    expect(windowState({ window: "five_hour", utilization: 0.4, resets_at: NOW }, NOW)).toBe("unknown");
  });
});
