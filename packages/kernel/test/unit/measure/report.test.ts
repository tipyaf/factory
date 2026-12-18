import { describe, expect, it } from "vitest";
import type { Tokens } from "../../../src/measure/claude-code-output.ts";
import type { RunRecord } from "../../../src/measure/record.ts";
import { buildReport, formatReport, isIsoDate, median } from "../../../src/measure/report.ts";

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

describe("REQ-043/S-7 the runs report by effort, and the gates' verifier runs by request", () => {
  const effortRecords = [
    run({ agent: "reviewer", step: "review", target: "REQ-010/S-1", effort: "medium", attempt: 1 }),
    run({ agent: "reviewer", step: "review", target: "REQ-010/S-1", effort: "medium", attempt: 2 }),
    run({ agent: "reviewer", step: "review", target: "REQ-010/S-2", effort: "medium", attempt: 1 }),
    run({ agent: "reviewer", step: "review", target: "REQ-010/S-3", effort: "high", attempt: 1 }),
    run({ agent: "reviewer", step: "review", target: "REQ-010/S-4", attempt: 1 }),
    run({ agent: "developer", step: "green", target: "REQ-010/S-1", effort: "medium", attempt: 2 }),
  ];

  it("REQ-043/S-7/AC-1 groups the reviewer's runs by effort with stories and retried runs", () => {
    const report = buildReport(effortRecords, { by: "effort", agent: "reviewer" });
    expect(report.groups.map((group) => group.key)).toEqual(["high", "medium", "none"]);
    expect(report.groups).toMatchObject([
      { key: "high", runs: 1, stories: 1, retried: 0 },
      { key: "medium", runs: 3, stories: 2, retried: 1 },
      { key: "none", runs: 1, stories: 1, retried: 0 },
    ]);
    const lines = formatReport(report).split("\n");
    const medium = lines.findIndex((line) => line.startsWith("medium: "));
    expect(lines[medium]?.startsWith("medium: 3 runs, cost ")).toBe(true);
    expect(lines[medium + 1]).toBe("  stories 2, runs after a refused attempt 1, per story 0.50");
    expect(lines).toContain("  stories 1, runs after a refused attempt 0, per story 0.00");
  });

  it("REQ-043/S-7/AC-1 keeps the other groupings free of the stories line", () => {
    const byAgent = buildReport(effortRecords, { by: "agent" });
    expect(byAgent.groups.map((group) => [group.key, group.runs])).toEqual([
      ["developer", 1],
      ["reviewer", 5],
    ]);
    expect(formatReport(byAgent)).not.toContain("stories");
    const reviewerOnly = buildReport(effortRecords, { by: "agent", agent: "reviewer" });
    expect(reviewerOnly.groups.map((group) => [group.key, group.runs])).toEqual([["reviewer", 5]]);
  });

  it("REQ-043/S-7/AC-2 keys the gates' verifier runs apart from the build runs of a request", () => {
    const report = buildReport(
      [
        run({ target: "REQ-010/S-1", step: "verify", agent: "verifier", cost_computed: 1 }),
        run({ target: "REQ-010/S-1", step: "red", agent: "test-author", cost_computed: 2 }),
        run({ target: "REQ-010", step: "verify", agent: "verifier", cost_computed: 0.5 }),
        run({ target: "REQ-011/S-1", step: "green", cost_computed: 3 }),
      ],
      { by: "request" },
    );
    expect(report.groups.map((group) => [group.key, group.runs, group.cost])).toEqual([
      ["REQ-010", 1, 2],
      ["REQ-010 gates", 2, 1.5],
      ["REQ-011", 1, 3],
    ]);
  });
});

describe("isIsoDate", () => {
  it("REQ-043/S-7/AC-3 names a real day: 2026-02-30 and 2026-13-01 are not dates", () => {
    expect(isIsoDate("2026-12-18")).toBe(true);
    expect(isIsoDate("2026-12-18T10:00:00Z")).toBe(true);
    expect(isIsoDate("2026-02-30")).toBe(false);
    expect(isIsoDate("2026-13-01")).toBe(false);
  });
});
