import { describe, expect, it } from "vitest";
import { parseRunOutput } from "../../../src/measure/claude-code-output.ts";

type Fields = Readonly<Record<string, unknown>>;

function resultEvent(fields: Fields): Fields {
  return { type: "result", subtype: "success", is_error: false, result: "OK", usage: {}, modelUsage: {}, ...fields };
}

function stream(...events: readonly Fields[]): string {
  return events.map((event) => JSON.stringify(event)).join("\n");
}

function modelUsage(input: number, output: number, cacheRead: number, cacheWrite: number): Fields {
  return {
    "claude-opus-5-5": {
      inputTokens: input,
      outputTokens: output,
      cacheReadInputTokens: cacheRead,
      cacheCreationInputTokens: cacheWrite,
    },
  };
}

/** The two ends of the run of REQ-066/S-3: the second turn starts when a background task ends. */
const FIRST = resultEvent({ duration_ms: 238238, num_turns: 15, total_cost_usd: 0.39, modelUsage: modelUsage(20, 9000, 400000, 50000) });
const SECOND = resultEvent({ duration_ms: 4413, num_turns: 1, total_cost_usd: 0.627, modelUsage: modelUsage(22, 9100, 450000, 90000) });

describe("REQ-082/S-2 a run that ends more than once", () => {
  it("REQ-082/S-2/AC-1 two ends add their durations and turns, the cost and tokens are the last ones", () => {
    const result = parseRunOutput(stream(FIRST, SECOND));
    const tokens = { input: 22, cache_write_5m: 90000, cache_write_1h: 0, cache_read: 450000, output: 9100 };
    expect(result.durationMs).toBe(242651);
    expect(result.turns).toBe(16);
    expect(result.costReported).toBe(0.627);
    expect(result.tokens).toEqual(tokens);
    expect(result.models).toEqual({ "claude-opus-5-5": tokens });
    expect(result.status).toBe("success");
  });

  it("REQ-082/S-2/AC-1 the status and the reason are those of the last end, whatever the first one was", () => {
    const failure = { is_error: true, terminal_reason: "max_turns", result: "stopped" };
    const failedLast = parseRunOutput(stream(FIRST, { ...SECOND, ...failure }));
    expect(failedLast.status).toBe("error");
    expect(failedLast.reason).toEqual({ code: "max_turns", message: "stopped" });
    expect([failedLast.durationMs, failedLast.turns]).toEqual([242651, 16]);
    const failedFirst = parseRunOutput(stream({ ...FIRST, ...failure }, SECOND));
    expect(failedFirst.status).toBe("success");
    expect(failedFirst.reason).toBeNull();
    expect([failedFirst.durationMs, failedFirst.turns]).toEqual([242651, 16]);
  });

  it("REQ-082/S-2/AC-2 an end without its turns gives no turns, the durations are still added", () => {
    const result = parseRunOutput(stream(FIRST, resultEvent({ duration_ms: 1000 }), SECOND));
    expect(result.turns).toBeNull();
    expect(result.durationMs).toBe(243651);
  });

  it("REQ-082/S-2/AC-2 an end whose duration is not a number gives no duration, the turns are still added", () => {
    const result = parseRunOutput(stream(FIRST, resultEvent({ duration_ms: "1000", num_turns: 2 }), SECOND));
    expect(result.durationMs).toBeNull();
    expect(result.turns).toBe(18);
  });
});
