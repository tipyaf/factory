import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseRunOutput } from "../../../src/measure/claude-code-output.ts";
import { buildRunRecord, type RunRecordInput } from "../../../src/measure/record.ts";
import { repoRoot } from "../../support/temp-workspace.ts";

const FIXTURES = join(repoRoot, "packages", "kernel", "test", "fixtures", "claude-code");

function fixture(name: string): string {
  return readFileSync(join(FIXTURES, name), "utf8");
}

const LIMIT_MESSAGE = "You've hit your session limit · resets 12:50am (Europe/Paris)";

function errorResult(fields: Readonly<Record<string, unknown>>): string {
  return JSON.stringify({ type: "result", subtype: "success", is_error: true, num_turns: 1, duration_ms: 10, ...fields });
}

describe("REQ-025/S-2 a failed run records its reason", () => {
  it("REQ-025/S-2/AC-1 a usage-limit refusal is named", () => {
    const result = parseRunOutput(fixture("usage-limit-2.1.307.jsonl"));
    expect(result.status).toBe("error");
    expect(result.reason).toEqual({ code: "usage_limit_reached", message: LIMIT_MESSAGE });
  });

  it("REQ-025/S-2/AC-1 the usage-limit code wins over the result event's api_error", () => {
    const text = fixture("usage-limit-2.1.307.jsonl").replace('"api_error":"usage_limit_reached","result"', '"api_error":"overloaded","result"');
    const result = parseRunOutput(text);
    expect(result.usageLimit).not.toBeNull();
    expect(result.reason?.code).toBe("usage_limit_reached");
  });

  it("REQ-025/S-2/AC-2 other errors and a missing result are named, a success has none", () => {
    expect(parseRunOutput(fixture("auth-error-2.1.307.jsonl")).reason).toEqual({
      code: "api_error",
      message: "Failed to authenticate: OAuth session expired and could not be refreshed",
    });
    expect(parseRunOutput(fixture("success-2.1.307-cut.jsonl")).reason).toEqual({ code: "no_result", message: "the output has no result event" });
    expect(parseRunOutput(fixture("success-2.1.307.jsonl")).reason).toBeNull();
  });

  it("REQ-025/S-2/AC-2 api_error comes before terminal_reason, empty texts are skipped", () => {
    expect(parseRunOutput(errorResult({ api_error: "overloaded_error", terminal_reason: "api_error", result: "x" })).reason?.code).toBe("overloaded_error");
    expect(parseRunOutput(errorResult({ api_error: "", terminal_reason: "max_turns", result: "x" })).reason?.code).toBe("max_turns");
    expect(parseRunOutput(errorResult({ api_error: null, terminal_reason: "", result: "x" })).reason?.code).toBe("run_error");
  });

  it("REQ-025/S-2/AC-3 the message is one short line", () => {
    const letters = "a".repeat(400);
    const result = parseRunOutput(errorResult({ result: `  first line\n\n\tsecond   line  ${letters}` }));
    expect(result.reason?.code).toBe("run_error");
    const message = result.reason?.message ?? "";
    expect(message.startsWith("first line second line ")).toBe(true);
    expect(message).toHaveLength(300);
    expect(message).toBe(`first line second line ${letters}`.slice(0, 300));
  });

  it("REQ-025/S-2/AC-3 the cut at 300 characters never splits a character", () => {
    const result = parseRunOutput(errorResult({ result: `${"a".repeat(299)}\u{1F6AB} refused` }));
    const message = result.reason?.message ?? "";
    expect(message.isWellFormed()).toBe(true);
    expect(message.startsWith("a".repeat(299))).toBe(true);
    expect(message.length).toBeLessThanOrEqual(300);
  });

  it("REQ-025/S-2/AC-3 without a result text the message falls back to the code", () => {
    expect(parseRunOutput(errorResult({ result: " \n\t " })).reason).toEqual({ code: "run_error", message: "run_error" });
    expect(parseRunOutput(errorResult({ terminal_reason: "max_turns" })).reason).toEqual({ code: "max_turns", message: "max_turns" });
  });

  it("REQ-025/S-2/AC-4 the record holds the reason of a failed run only", () => {
    const base: Omit<RunRecordInput, "output"> = {
      target: "REQ-010/S-1",
      step: "red",
      agent: "test-author",
      attempt: 1,
      rawRef: ".factory/state/raw/run-1.jsonl",
    };
    const context = { runId: "run-20261207T100000000Z-0000", at: "2026-12-07T10:00:00.000Z", level: "L0", cost: 0 };
    const failed = buildRunRecord({ ...base, output: parseRunOutput(fixture("usage-limit-2.1.307.jsonl")) }, context);
    expect(failed.problems).toEqual([]);
    expect(failed.record?.status).toBe("error");
    expect(failed.record?.reason).toEqual({ code: "usage_limit_reached", message: LIMIT_MESSAGE });
    const success = buildRunRecord({ ...base, output: parseRunOutput(fixture("success-2.1.307.jsonl")) }, context);
    expect(success.record?.status).toBe("success");
    expect(Object.keys(success.record ?? {})).not.toContain("reason");
  });
});
