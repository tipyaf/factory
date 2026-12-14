import { describe, expect, it } from "vitest";
import type { RunRecord } from "../../../src/measure/record.ts";
import { prBody } from "../../../src/story/pr-body.ts";
import type { StepRecord } from "../../../src/story/steps.ts";

const TOKENS = { input: 0, cache_write_5m: 0, cache_write_1h: 0, cache_read: 0, output: 0 };

function runRecord(target: string, step: string, computed: number): RunRecord {
  return {
    run_id: `${target}-${step}`,
    at: "2026-12-07T10:00:00.000Z",
    level: "L0",
    target,
    step,
    agent: "test-author",
    attempt: 1,
    engine: "claude-code",
    engine_version: "2.1.307",
    models: {},
    tokens: TOKENS,
    duration_ms: 1000,
    turns: 1,
    cost_reported: computed,
    cost_computed: computed,
    status: "success",
    raw_ref: "raw.jsonl",
  };
}

const BASE = {
  request: "REQ-010",
  title: "Arithmetic",
  stories: [
    { target: "REQ-010/S-1", title: "Double and half", commit: "abc1234" },
    { target: "REQ-010/S-2", title: "Square", commit: "def5678" },
  ],
  runs: [runRecord("REQ-010/S-1", "red", 0.5), runRecord("REQ-010/S-2", "green", 0.25)],
  checks: [{ name: "unit tests", ok: true }],
};

function reviewRed(target: string, fields: Partial<StepRecord> = {}): StepRecord {
  return { at: "2026-12-07T10:00:00.000Z", level: "L0", target, step: "review_red", ...fields };
}

const MATH = "packages/kernel/test/unit/math.test.ts";
const SQUARE = "packages/kernel/test/unit/square.test.ts";
const DATA = "packages/kernel/test/support/data.ts";

describe("REQ-029/S-2 the pull request body lists what fix rounds changed in the tests", () => {
  it("REQ-029/S-2/AC-8 writes both sections after the cost table in record order, and none without changes", () => {
    const steps = [
      reviewRed("REQ-010/S-1", { changedTests: [{ file: MATH, title: "REQ-010/S-1/AC-2 halves" }, { file: MATH, title: "REQ-010/S-1/AC-1 doubles" }] }),
      reviewRed("REQ-010/S-2", { changedTests: [{ file: SQUARE, title: "REQ-010/S-2/AC-1 squares" }], supportChanged: [DATA] }),
    ];
    const lines = prBody({ ...BASE, steps }).split("\n");
    const expected = [
      "### Existing tests changed by fix rounds",
      `- REQ-010/S-1: ${MATH} "REQ-010/S-1/AC-2 halves"`,
      `- REQ-010/S-1: ${MATH} "REQ-010/S-1/AC-1 doubles"`,
      `- REQ-010/S-2: ${SQUARE} "REQ-010/S-2/AC-1 squares"`,
      "### Test support changed in fix rounds",
      `- REQ-010/S-2: ${DATA}`,
    ];
    const positions = ["### Cost", "| total | 2 | 0.75 |", ...expected].map((line) => lines.indexOf(line));
    for (const position of positions) expect(position).toBeGreaterThanOrEqual(0);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
    expect(lines.filter((line) => line.startsWith("- REQ-010/"))).toEqual(expected.filter((line) => line.startsWith("- ")));

    const none = [reviewRed("REQ-010/S-1"), reviewRed("REQ-010/S-2")];
    const body = prBody({ ...BASE, steps: none });
    expect(body).not.toContain("changed");
    expect(body).toBe(prBody(BASE));
  });
});
