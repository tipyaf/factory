import { describe, expect, it } from "vitest";
import { parseModelId, resolveModel } from "../../../src/measure/models.ts";
import type { PriceTable } from "../../../src/measure/pricing.ts";

const MONTH = "2026-12";
const PRICES = { input: 4, cache_write_5m: 5, cache_write_1h: 8, cache_read: 0.2, output: 20 };

function table(...models: readonly string[]): PriceTable {
  return { month: MONTH, models: Object.fromEntries(models.map((model) => [model, PRICES])) };
}

/** The code and message of the problem of a value that must not resolve. */
function refusal(value: string, prices: PriceTable | undefined): { code: string; message: string } {
  const result = resolveModel("developer", value, prices, MONTH);
  if (!("problem" in result)) throw new Error(`${value} resolved to ${JSON.stringify(result)}`);
  return { code: result.problem.code, message: result.problem.message };
}

describe("REQ-052/S-1 a family at latest resolves to an exact model ID", () => {
  it("REQ-052/S-1/AC-1 takes the highest version of the family, compared as numbers", () => {
    const cases: readonly [string, readonly string[], string][] = [
      ["opus@latest", ["claude-opus-5", "claude-opus-5-10", "claude-opus-5-9"], "claude-opus-5-10"],
      ["fable@latest", ["claude-fable-5-2", "claude-fable-5", "claude-opus-6"], "claude-fable-5-2"],
      ["opus@latest", ["claude-opus-5-6", "claude-opus-6-0", "claude-opus-6"], "claude-opus-6"],
      ["haiku@latest", ["claude-haiku-4-5", "claude-haiku-9-9-20251001"], "claude-haiku-4-5"],
    ];
    for (const [value, models, expected] of cases) {
      expect(resolveModel("developer", value, table(...models), MONTH), value).toEqual({ model: expected });
      // The order of the table's rows does not matter.
      expect(resolveModel("developer", value, table(...[...models].reverse()), MONTH), `${value}, reversed`).toEqual({ model: expected });
    }
  });

  it("REQ-052/S-1/AC-1 an exact ID, an alias and a dated ID come back unchanged with no table", () => {
    for (const value of ["claude-opus-5-5", "opus", "claude-sonnet-5-6[1m]", "claude-opus-4-1@20250805"]) {
      expect(resolveModel("developer", value, undefined, MONTH), value).toEqual({ model: value });
    }
  });

  it("REQ-052/S-1/AC-1 a model ID is read as family, major and minor, and a dated one is not read", () => {
    expect(parseModelId("claude-opus-5-10")).toEqual({ family: "opus", major: 5, minor: 10 });
    expect(parseModelId("claude-opus-6")).toEqual({ family: "opus", major: 6, minor: 0 });
    expect(parseModelId("claude-opus-6-0")).toEqual(parseModelId("claude-opus-6"));
    for (const id of ["claude-haiku-4-5-20251001", "claude-haiku-20251001", "claude-sonnet-5-6[1m]", "opus"]) {
      expect(parseModelId(id), id).toBeUndefined();
    }
  });

  it("REQ-052/S-1/AC-2 a malformed value and an unknown family are AGENT_MODEL_INVALID, naming the agent and the value", () => {
    const prices = table("claude-opus-5-6", "claude-sonnet-5-6");
    for (const value of ["opus@5", "@latest", "claude-opus-5-6@latest", "Opus@latest", "opus@latest[1m]", "claude-opus-4-1@2025080"]) {
      const { code, message } = refusal(value, prices);
      expect(code, value).toBe("AGENT_MODEL_INVALID");
      expect(message, value).toContain("developer");
      expect(message, value).toContain(value);
    }
    const unknown = refusal("gpt@latest", prices);
    expect(unknown.code).toBe("AGENT_MODEL_INVALID");
    for (const part of ["developer", "gpt", MONTH]) expect(unknown.message).toContain(part);
  });

  it("REQ-052/S-1/AC-2 a family at latest with no table is PRICE_TABLE_MISSING, naming the month", () => {
    const { code, message } = refusal("opus@latest", undefined);
    expect(code).toBe("PRICE_TABLE_MISSING");
    expect(message).toContain(MONTH);
  });
});
