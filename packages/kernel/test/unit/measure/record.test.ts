import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseRunOutput } from "../../../src/measure/claude-code-output.ts";
import { buildRunRecord, nextRunId, type RunRecordInput } from "../../../src/measure/record.ts";
import { repoRoot } from "../../support/temp-workspace.ts";

const OUTPUT = parseRunOutput(readFileSync(join(repoRoot, "packages", "kernel", "test", "fixtures", "claude-code", "success-2.1.307.jsonl"), "utf8"));

const INPUT: RunRecordInput = {
  target: "REQ-010/S-1",
  step: "green",
  agent: "developer",
  attempt: 2,
  rawRef: ".factory/state/raw/run-1.jsonl",
  output: OUTPUT,
};

const CONTEXT = { runId: "run-20261207T100000000Z-0000", at: "2026-12-07T10:00:00.000Z", level: "L0", cost: 0.339456 };

describe("REQ-005/S-3 run records, pure parts", () => {
  it("REQ-005/S-3/AC-1 required inputs missing give RUN_RECORD_INVALID and no record", () => {
    const bad = { ...INPUT, target: "", step: " ", agent: "", attempt: 0, rawRef: "elsewhere/run.jsonl" };
    const result = buildRunRecord(bad, CONTEXT);
    expect(result.record).toBeUndefined();
    expect(result.problems.map((item) => `${item.code} ${item.message}`)).toEqual([
      "RUN_RECORD_INVALID `target` is required",
      "RUN_RECORD_INVALID `step` is required",
      "RUN_RECORD_INVALID `agent` is required",
      "RUN_RECORD_INVALID `attempt` must be a whole number of 1 or more",
      "RUN_RECORD_INVALID `raw_ref` must be a file under .factory/state/raw/",
    ]);
    expect(buildRunRecord({ ...INPUT, attempt: 1.5 }, CONTEXT).problems).toHaveLength(1);
    expect(buildRunRecord({ ...INPUT, rawRef: ".factory/state/raw/" }, CONTEXT).problems).toHaveLength(1);
    expect(buildRunRecord({ ...INPUT, attempt: 1 }, CONTEXT).problems).toEqual([]);
    expect(buildRunRecord(INPUT, CONTEXT).record).toEqual({
      run_id: CONTEXT.runId,
      at: CONTEXT.at,
      level: "L0",
      target: "REQ-010/S-1",
      step: "green",
      agent: "developer",
      attempt: 2,
      engine: "claude-code",
      engine_version: "2.1.307",
      requested_model: null,
      effort: null,
      models: OUTPUT.models,
      tokens: OUTPUT.tokens,
      duration_ms: 2237,
      turns: 1,
      cost_reported: 0.339456,
      cost_computed: 0.339456,
      status: "success",
      raw_ref: ".factory/state/raw/run-1.jsonl",
      context: { window: 1000000, turns: 1, peak: 42423, peak_turn: 1, drops: 0, compact_events: 0, series: [42423], series_step: 1 },
    });
  });

  it("REQ-005/S-3/AC-2 run IDs are unique and sort in recording order", () => {
    const at = "2026-12-07T10:00:00.123Z";
    const first = nextRunId(at, undefined);
    const second = nextRunId(at, first);
    const third = nextRunId("2026-12-07T10:00:01.000Z", second);
    expect(first).toBe("run-20261207T100000123Z-0000");
    expect(second).toBe("run-20261207T100000123Z-0001");
    expect(third).toBe("run-20261207T100001000Z-0000");
    const skewed = nextRunId("2026-12-07T09:59:59.000Z", third);
    expect(skewed).toBe("run-20261207T100001000Z-0001");
    expect([skewed, first, third, second].sort()).toEqual([first, second, third, skewed]);
    expect(nextRunId(at, "not-a-run-id")).toBe(first);
    expect(nextRunId(at, `x${third}`)).toBe(first);
    expect(nextRunId(at, `${third}x`)).toBe(first);
  });
});
