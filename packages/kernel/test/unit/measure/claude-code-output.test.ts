import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseRunOutput, readRunOutput } from "../../../src/measure/claude-code-output.ts";
import { repoRoot } from "../../support/temp-workspace.ts";

const FIXTURES = join(repoRoot, "packages", "kernel", "test", "fixtures", "claude-code");

function fixture(name: string): string {
  return readFileSync(join(FIXTURES, name), "utf8");
}

const SUCCESS_TOKENS = { input: 2, cache_write_5m: 0, cache_write_1h: 42421, cache_read: 0, output: 4 };

describe("REQ-005/S-1 read a headless run's output", () => {
  it("REQ-005/S-1/AC-1 reads the captured successful run", async () => {
    const result = await readRunOutput(join(FIXTURES, "success-2.1.307.jsonl"));
    expect(result).toEqual({
      status: "success",
      sessionId: "a12cbb26-27d8-4079-8235-1c602665df6f",
      model: "claude-opus-5-5",
      engineVersion: "2.1.307",
      durationMs: 2237,
      turns: 1,
      costReported: 0.339456,
      tokens: SUCCESS_TOKENS,
      models: { "claude-opus-5-5": SUCCESS_TOKENS },
      problems: [],
      warnings: [],
      usageLimit: null,
      context: { turns: 1, series: [42423], peak: 42423, peakTurn: 1, window: 1000000, drops: 0, compactEvents: 0 },
      reason: null,
    });
  });

  it("REQ-005/S-1/AC-1 an error run is read from is_error, whatever its subtype", () => {
    const result = parseRunOutput(fixture("auth-error-2.1.307.jsonl"));
    expect(result.status).toBe("error");
    expect(result.tokens).toEqual({ input: 0, cache_write_5m: 0, cache_write_1h: 0, cache_read: 0, output: 0 });
    expect(result.models).toEqual({});
    expect(result.costReported).toBe(0);
    const flipped = fixture("success-2.1.307.jsonl").replace('"is_error":false', '"is_error":true');
    expect(parseRunOutput(flipped).status).toBe("error");
  });

  it("REQ-005/S-1/AC-1 without the duration split, every cache write is 5-minute", () => {
    const text = fixture("success-2.1.307.jsonl").replace(/"cache_creation":\{[^}]*\},"inference_geo"/g, '"inference_geo"');
    expect(parseRunOutput(text).models).toEqual({
      "claude-opus-5-5": { input: 2, cache_write_5m: 42421, cache_write_1h: 0, cache_read: 0, output: 4 },
    });
  });

  it("REQ-005/S-1/AC-2 values that are not numbers or objects count as nothing", () => {
    const text = fixture("two-models-2.1.307.jsonl")
      .replace('"inputTokens":1200', '"inputTokens":"1200"')
      .replace('"duration_ms":2237', '"duration_ms":"2237"')
      .replace('"num_turns":1', '"num_turns":null')
      .replace('"modelUsage":{', '"modelUsage":{"broken":5,');
    const result = parseRunOutput(text);
    expect(Object.keys(result.models)).toEqual(["claude-opus-5-5", "claude-haiku-5-5"]);
    expect(result.models["claude-haiku-5-5"]?.input).toBe(0);
    expect([result.durationMs, result.turns]).toEqual([null, null]);
    const init = text.replace('"session_id":"a12cbb26-27d8-4079-8235-1c602665df6f","tools"', '"session_id":7,"tools"');
    expect(parseRunOutput(init).sessionId).toBeUndefined();
  });

  it("REQ-005/S-1/AC-2 keeps tokens per model and splits cache writes by the run's 1-hour share", () => {
    const result = parseRunOutput(fixture("two-models-2.1.307.jsonl"));
    expect(result.models).toEqual({
      "claude-opus-5-5": { input: 2, cache_write_5m: 8484, cache_write_1h: 33937, cache_read: 0, output: 4 },
      "claude-haiku-5-5": { input: 1200, cache_write_5m: 1516, cache_write_1h: 6063, cache_read: 5000, output: 300 },
    });
    expect(result.tokens).toEqual({ input: 1202, cache_write_5m: 10000, cache_write_1h: 40000, cache_read: 5000, output: 304 });
    expect(result.costReported).toBe(0.3157261);
  });

  it("REQ-005/S-1/AC-3 a run cut before its result is incomplete", () => {
    const result = parseRunOutput(fixture("success-2.1.307-cut.jsonl"));
    expect(result.status).toBe("incomplete");
    expect(result.problems).toEqual([{ code: "MEASURE_NO_RESULT", message: "the output has no result event", line: 2 }]);
    expect(result.model).toBe("claude-opus-5-5");
    expect(result.sessionId).toBe("a12cbb26-27d8-4079-8235-1c602665df6f");
    expect([result.durationMs, result.turns, result.costReported]).toEqual([null, null, null]);
    expect(result.tokens).toEqual({ input: 0, cache_write_5m: 0, cache_write_1h: 0, cache_read: 0, output: 0 });
    expect(parseRunOutput("").problems).toEqual([{ code: "MEASURE_NO_RESULT", message: "the output has no result event", line: 1 }]);
  });

  it("REQ-005/S-1/AC-4 a line that is not JSON is a warning, the rest is read", () => {
    const result = parseRunOutput(fixture("success-2.1.307-garbage.jsonl"));
    expect(result.warnings).toEqual([{ code: "OUTPUT_LINE_INVALID", message: "line 2 is not JSON", line: 2 }]);
    const { warnings, ...rest } = result;
    const { warnings: none, ...expected } = parseRunOutput(fixture("success-2.1.307.jsonl"));
    expect(rest).toEqual(expected);
    expect([warnings.length, none.length]).toEqual([1, 0]);
  });

  it("REQ-005/S-1/AC-4 blank lines and JSON that is not an event are skipped or warned", () => {
    const text = ["", fixture("success-2.1.307.jsonl").trim(), "", "[1,2]", "42", "null", ""].join("\r\n");
    const result = parseRunOutput(text);
    expect(result.status).toBe("success");
    expect(result.warnings.map((item) => item.line)).toEqual([6, 7, 8]);
    expect(result.warnings.every((item) => item.code === "OUTPUT_LINE_INVALID")).toBe(true);
    expect(result.warnings[0]?.message).toBe("line 6 is not a JSON event");
    const others = [
      '{"type":"system","subtype":"hook_started","model":"hook"}',
      '{"type":"user","subtype":"init","model":"user"}',
      fixture("success-2.1.307.jsonl").trim(),
      '{"type":"system","subtype":"init","model":"second"}',
    ].join("\n");
    expect(parseRunOutput(others).model).toBe("claude-opus-5-5");
  });
});
