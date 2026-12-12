import { describe, expect, it } from "vitest";
import type { Tokens } from "../../../src/measure/claude-code-output.ts";
import type { RunRecord } from "../../../src/measure/record.ts";
import { buildReport, formatReport, median } from "../../../src/measure/report.ts";

function tokens(partial: Partial<Tokens>): Tokens {
  return { input: 0, cache_write_5m: 0, cache_write_1h: 0, cache_read: 0, output: 0, ...partial };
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
    cost_reported: 0.5,
    cost_computed: 0.4,
    status: "success",
    raw_ref: ".factory/state/raw/a.jsonl",
    ...partial,
  };
}

describe("REQ-005/S-4 the runs report, pure parts", () => {
  it("REQ-005/S-4/AC-1 totals, medians and cost per group", () => {
    expect([median([3, 1, 2]), median([4, 1, 3, 2]), median([])]).toEqual([2, 2.5, null]);
    const report = buildReport(
      [
        run({ tokens: tokens({ output: 100 }), duration_ms: 3000 }),
        run({ tokens: tokens({ output: 300 }), duration_ms: null, cost_computed: null }),
        run({ tokens: tokens({ output: 200 }), duration_ms: 1000 }),
        run({ agent: "test-author", cost_computed: null, cost_reported: null, duration_ms: null }),
      ],
      { by: "agent" },
    );
    expect(report.groups.map((group) => group.key)).toEqual(["developer", "test-author"]);
    expect(report.groups[0]).toMatchObject({
      runs: 3,
      tokens: { total: tokens({ output: 600 }), median: tokens({ output: 200 }) },
      cost: 1.3,
      cost_estimated: true,
      median_duration_ms: 2000,
    });
    expect(report.groups[1]).toMatchObject({ runs: 1, cost: null, cost_estimated: false, median_duration_ms: null, cache_read_share: null });
    expect(formatReport(report)).toBe(
      [
        "developer: 3 runs, cost 1.3* USD, median duration 2000 ms, cache read share -",
        "  input: total 0, median 0",
        "  cache_write_5m: total 0, median 0",
        "  cache_write_1h: total 0, median 0",
        "  cache_read: total 0, median 0",
        "  output: total 600, median 200",
        "test-author: 1 run, cost - USD, median duration - ms, cache read share -",
        "  input: total 0, median 0",
        "  cache_write_5m: total 0, median 0",
        "  cache_write_1h: total 0, median 0",
        "  cache_read: total 0, median 0",
        "  output: total 0, median 0",
        "* includes the cost Claude Code reported where none was computed",
        "",
      ].join("\n"),
    );
  });

  it("REQ-005/S-4/AC-2 keeps runs of the target and groups by target", () => {
    const records = [run({ target: "REQ-010/S-2" }), run({ target: "REQ-010/S-1" }), run({ target: "REQ-011/S-1" }), run({ target: "REQ-0101/S-1" })];
    const byRequest = buildReport(records, { by: "target", target: "REQ-010" });
    expect(byRequest.groups.map((group) => [group.key, group.runs])).toEqual([
      ["REQ-010/S-1", 1],
      ["REQ-010/S-2", 1],
    ]);
    expect(byRequest.target).toBe("REQ-010");
    expect(buildReport(records, { by: "agent", target: "REQ-010/S-2" }).groups.map((group) => group.runs)).toEqual([1]);
    expect(buildReport(records, { by: "agent" }).target).toBeNull();
  });

  it("REQ-005/S-4/AC-3 cache read share is cache read over all input tokens", () => {
    const report = buildReport([run({ tokens: tokens({ input: 100, cache_write_5m: 60, cache_write_1h: 40, cache_read: 800 }) })], { by: "agent" });
    expect(report.groups[0]?.cache_read_share).toBe(0.8);
    expect(formatReport(report).split("\n")[0]).toBe("developer: 1 run, cost 0.4 USD, median duration 1000 ms, cache read share 0.80");
    expect(formatReport(report).split("\n").slice(-2)).toEqual(["  output: total 0, median 0", ""]);
    expect(formatReport(buildReport([], { by: "agent" }))).toBe("No runs.\n");
  });
});

describe("REQ-016/S-5 the runs report grouped by request", () => {
  it("REQ-016/S-5/AC-1 groups runs by the request part of their target", () => {
    const report = buildReport(
      [run({ target: "REQ-010/S-1" }), run({ target: "REQ-011/S-1" }), run({ target: "REQ-010/S-2" }), run({ target: "REQ-010/S-1" })],
      { by: "request" },
    );
    expect(report.groups.map((group) => [group.key, group.runs])).toEqual([
      ["REQ-010", 3],
      ["REQ-011", 1],
    ]);
  });

  it("REQ-016/S-5/AC-1 keeps a request whose ID extends another apart from it", () => {
    const report = buildReport([run({ target: "REQ-0101/S-1" }), run({ target: "REQ-010/S-1" })], { by: "request" });
    expect(report.groups.map((group) => [group.key, group.runs])).toEqual([
      ["REQ-010", 1],
      ["REQ-0101", 1],
    ]);
  });
});
