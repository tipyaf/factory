import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseRunOutput } from "../../../src/measure/claude-code-output.ts";
import { buildRunRecord, type RunRecordInput } from "../../../src/measure/record.ts";
import { repoRoot } from "../../support/temp-workspace.ts";

const OUTPUT = parseRunOutput(readFileSync(join(repoRoot, "packages", "kernel", "test", "fixtures", "claude-code", "success-2.1.307.jsonl"), "utf8"));

const INPUT: RunRecordInput = {
  target: "REQ-010/S-1",
  step: "green",
  agent: "developer",
  attempt: 1,
  rawRef: ".factory/state/raw/run-1.jsonl",
  output: OUTPUT,
};

const CONTEXT = { runId: "run-20261207T100000000Z-0000", at: "2026-12-07T10:00:00.000Z", level: "L1", cost: 0.339456 };

describe("REQ-006/S-4 run records keep the requested model and effort", () => {
  it("REQ-006/S-4/AC-1 the record keeps what was requested", () => {
    const { record, problems } = buildRunRecord({ ...INPUT, requestedModel: "claude-sonnet-5-5", effort: "medium" }, CONTEXT);
    expect(problems).toEqual([]);
    expect(record).toMatchObject({ requested_model: "claude-sonnet-5-5", effort: "medium", models: OUTPUT.models });
  });

  it("REQ-006/S-4/AC-2 null when nothing was requested", () => {
    const explicit = buildRunRecord({ ...INPUT, requestedModel: null, effort: null }, CONTEXT).record;
    expect(explicit?.requested_model).toBeNull();
    expect(explicit?.effort).toBeNull();
    const omitted = buildRunRecord(INPUT, CONTEXT).record;
    expect(omitted?.requested_model).toBeNull();
    expect(omitted?.effort).toBeNull();
  });
});
