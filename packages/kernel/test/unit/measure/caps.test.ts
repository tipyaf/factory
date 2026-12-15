import { describe, expect, it } from "vitest";
import { checkCostCaps } from "../../../src/measure/caps.ts";
import type { RunRecord } from "../../../src/measure/record.ts";
import type { CostCaps } from "../../../src/story/config.ts";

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

const RUNS: readonly RunRecord[] = [
  run({ target: "REQ-010/S-1", cost_computed: 0.4, cost_reported: 0.9 }),
  run({ target: "REQ-010/S-1", cost_computed: null, cost_reported: 0.35 }),
  run({ target: "REQ-010/S-1", cost_computed: null, cost_reported: null }),
  run({ target: "REQ-010/S-2", cost_computed: 1 }),
  run({ target: "REQ-011/S-1", cost_computed: 9 }),
];

function caps(story: number | null, request: number | null): CostCaps {
  return { story, request, problems: [] };
}

describe("REQ-014/S-2 spent against the caps", () => {
  it("REQ-014/S-2/AC-1 sums the spent per story and per request", () => {
    expect(checkCostCaps(RUNS, "REQ-010/S-1", caps(null, null))).toEqual({ story: 0.75, request: 1.75, reached: null, problem: null });
  });

  it("REQ-014/S-2/AC-1 a request prefix does not match a longer request ID", () => {
    const runs = [...RUNS, run({ target: "REQ-0100/S-1", cost_computed: 3 })];
    expect(checkCostCaps(runs, "REQ-010/S-1", caps(null, null)).request).toBe(1.75);
  });

  it("REQ-014/S-2/AC-2 a story cap equal to the spent is reached", () => {
    const result = checkCostCaps(RUNS, "REQ-010/S-1", caps(0.75, null));
    expect(result.reached).toBe("story");
    expect(result.problem?.code).toBe("COST_CAP_REACHED");
    const message = result.problem?.message ?? "";
    expect(message).toContain("REQ-010/S-1");
    expect(message).toContain("cost_caps.story");
    expect(message).toMatch(/0\.75[\s\S]*0\.75/);
    expect(message).toContain(".factory/project.yaml");
  });

  it("REQ-014/S-2/AC-2 a story cap above the spent is not reached", () => {
    expect(checkCostCaps(RUNS, "REQ-010/S-1", caps(0.76, null))).toMatchObject({ reached: null, problem: null });
  });

  it("REQ-014/S-2/AC-3 a request cap below the spent is reached", () => {
    const result = checkCostCaps(RUNS, "REQ-010/S-2", caps(5, 1.5));
    expect(result).toMatchObject({ story: 1, request: 1.75, reached: "request" });
    expect(result.problem?.code).toBe("COST_CAP_REACHED");
    const message = result.problem?.message ?? "";
    expect(message).toContain("REQ-010");
    expect(message).not.toContain("REQ-010/S-2");
    expect(message).toContain("cost_caps.request");
    expect(message).toContain("1.50");
    expect(message).toContain("1.75");
    expect(message).toContain(".factory/project.yaml");
  });

  it("REQ-014/S-2/AC-3 when both caps are reached, the story one is named", () => {
    const result = checkCostCaps(RUNS, "REQ-010/S-2", caps(1, 1.5));
    expect(result.reached).toBe("story");
    expect(result.problem?.message).toContain("cost_caps.story");
  });
});

const REQUEST_RUNS: readonly RunRecord[] = [
  run({ target: "REQ-010", cost_computed: 3 }),
  run({ target: "REQ-010", cost_computed: 2.5 }),
  run({ target: "REQ-010/S-1", cost_computed: 0.75 }),
  run({ target: "REQ-011", cost_computed: 9 }),
  run({ target: "REQ-0100", cost_computed: 3 }),
];

describe("REQ-030/S-8 a run whose target is a request is capped by the request's cap", () => {
  it("REQ-030/S-8/AC-1 a request-target run is not refused at the story cap", () => {
    expect(checkCostCaps(REQUEST_RUNS, "REQ-010", caps(5, 40))).toEqual({ story: 5.5, request: 6.25, reached: null, problem: null });
  });

  it("REQ-030/S-8/AC-1 a story cap below the spent does not apply to a request target", () => {
    expect(checkCostCaps(REQUEST_RUNS, "REQ-010", caps(1, null))).toMatchObject({ reached: null, problem: null });
  });

  it("REQ-030/S-8/AC-2 a request cap equal to the spent refuses a request-target run", () => {
    const result = checkCostCaps(REQUEST_RUNS, "REQ-010", caps(1, 6.25));
    expect(result.reached).toBe("request");
    expect(result.problem?.code).toBe("COST_CAP_REACHED");
    const message = result.problem?.message ?? "";
    expect(message).toContain("REQ-010");
    expect(message).toContain("cost_caps.request");
    expect(message).toMatch(/6\.25[\s\S]*6\.25/);
    expect(message).toContain(".factory/project.yaml");
    expect(message).not.toContain("cost_caps.story");
  });

  it("REQ-030/S-8/AC-2 a request cap above the spent does not refuse a request-target run", () => {
    expect(checkCostCaps(REQUEST_RUNS, "REQ-010", caps(1, 6.26))).toMatchObject({ reached: null, problem: null });
  });

  it("REQ-030/S-8/AC-3 a story's request total counts the request's own runs and the story cap still applies", () => {
    expect(checkCostCaps(REQUEST_RUNS, "REQ-010/S-1", caps(null, null))).toMatchObject({ story: 0.75, request: 6.25, reached: null });
    const result = checkCostCaps(REQUEST_RUNS, "REQ-010/S-1", caps(0.75, null));
    expect(result.reached).toBe("story");
    const message = result.problem?.message ?? "";
    expect(message).toContain("REQ-010/S-1");
    expect(message).toContain("cost_caps.story");
  });

  it("REQ-030/S-8/AC-3 a story target stops at the request cap passed by the request's own runs", () => {
    const result = checkCostCaps(REQUEST_RUNS, "REQ-010/S-1", caps(5, 6));
    expect(result.reached).toBe("request");
    const message = result.problem?.message ?? "";
    expect(message).toContain("REQ-010");
    expect(message).not.toContain("REQ-010/S-1");
    expect(message).toContain("cost_caps.request");
  });
});
