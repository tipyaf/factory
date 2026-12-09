import { describe, expect, it } from "vitest";
import { readEngineUsage } from "../../../src/compare/engine-usage.ts";
import { engineResult } from "../../support/fixtures.ts";

describe("readEngineUsage", () => {
  it("REQ-013/S-2/AC-1 maps each token count of the result's usage to its category", () => {
    const result = {
      type: "result",
      is_error: false,
      usage: { input_tokens: 12, cache_creation_input_tokens: 300, cache_read_input_tokens: 40, output_tokens: 9 },
    };
    expect(readEngineUsage(result)).toEqual({ input: 12, cacheWrite: 300, cacheRead: 40, output: 9 });
  });

  it("REQ-013/S-2/AC-1 reads the usage of a real engine result", () => {
    expect(readEngineUsage(engineResult("success-2.1.307.jsonl"))).toEqual({
      input: 2,
      cacheWrite: 42421,
      cacheRead: 0,
      output: 4,
    });
  });

  it("REQ-013/S-2/AC-2 counts missing cache fields as 0", () => {
    const result = { type: "result", is_error: false, usage: { input_tokens: 5, output_tokens: 3 } };
    expect(readEngineUsage(result)).toEqual({ input: 5, cacheWrite: 0, cacheRead: 0, output: 3 });
  });

  it("REQ-013/S-2/AC-2 does not count a missing required token count as 0", () => {
    const result = { type: "result", is_error: false, usage: { cache_read_input_tokens: 40, output_tokens: 3 } };
    expect(readEngineUsage(result)).toMatchObject({ code: "USAGE_UNREADABLE" });
  });

  it("REQ-013/S-2/AC-2 reports a cache count that is present but not a number instead of counting it as 0", () => {
    const result = {
      type: "result",
      is_error: false,
      usage: { input_tokens: 5, output_tokens: 3, cache_read_input_tokens: "40" },
    };
    expect(readEngineUsage(result)).toMatchObject({ code: "USAGE_UNREADABLE" });
  });

  it("REQ-013/S-2/AC-3 returns ENGINE_ERROR with the result's text when the run failed", () => {
    const result = { type: "result", is_error: true, result: "Not logged in" };
    const outcome: unknown = readEngineUsage(result);
    expect(outcome).toMatchObject({ code: "ENGINE_ERROR" });
    expect((outcome as { message: unknown }).message).toEqual(expect.stringContaining("Not logged in"));
  });

  it("REQ-013/S-2/AC-3 returns USAGE_UNREADABLE when the result has no usage", () => {
    const result = { type: "result", is_error: false, result: "OK" };
    expect(readEngineUsage(result)).toMatchObject({ code: "USAGE_UNREADABLE" });
  });

  it("REQ-013/S-2/AC-3 reports a failed real run as ENGINE_ERROR even though it carries a usage", () => {
    const outcome: unknown = readEngineUsage(engineResult("auth-error-2.1.307.jsonl"));
    expect(outcome).toMatchObject({ code: "ENGINE_ERROR" });
    expect((outcome as { message: unknown }).message).toEqual(
      expect.stringContaining("Failed to authenticate: OAuth session expired and could not be refreshed"),
    );
  });

  it("REQ-013/S-2/AC-3 returns USAGE_UNREADABLE when the usage lacks output_tokens", () => {
    const result = { type: "result", is_error: false, usage: { input_tokens: 5 } };
    expect(readEngineUsage(result)).toMatchObject({ code: "USAGE_UNREADABLE" });
  });

  it("REQ-013/S-2/AC-3 returns USAGE_UNREADABLE when the usage is null, without throwing", () => {
    const result = { type: "result", is_error: false, usage: null };
    expect(readEngineUsage(result)).toMatchObject({ code: "USAGE_UNREADABLE" });
  });

  it("REQ-013/S-2/AC-3 gives ENGINE_ERROR a message when the result is not a text", () => {
    const outcome: unknown = readEngineUsage({ type: "result", is_error: true });
    expect(outcome).toMatchObject({ code: "ENGINE_ERROR" });
    const message = (outcome as { message: unknown }).message;
    expect(typeof message).toBe("string");
    expect((message as string).length).toBeGreaterThan(0);
  });
});
