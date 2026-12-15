import { describe, expect, it } from "vitest";
import type { RunRecord } from "../../../src/measure/record.ts";
import { runAlerts, runThresholds } from "../../../src/measure/thresholds.ts";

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
