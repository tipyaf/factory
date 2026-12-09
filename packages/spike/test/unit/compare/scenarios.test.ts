import { describe, expect, it } from "vitest";
import { scenarioVerdict } from "../../../src/compare/scenarios.ts";

type ProbeResult = Parameters<typeof scenarioVerdict>[0];

const usage = {
  library: { input: 12, cacheWrite: null, cacheRead: null, output: 9 },
  engine: null,
};

describe("scenarioVerdict", () => {
  it("REQ-013/S-3/AC-1 fails naming only the scenario that failed", () => {
    const result: ProbeResult = {
      toolCall: { pass: true },
      streaming: { pass: false, message: "no text chunk arrived" },
      structuredOutput: { pass: true },
      usage,
    };
    expect(scenarioVerdict(result)).toEqual({ status: "fail", failing: ["streaming"] });
  });

  it("REQ-013/S-3/AC-1 passes when the three functional scenarios pass", () => {
    const result: ProbeResult = {
      toolCall: { pass: true },
      streaming: { pass: true },
      structuredOutput: { pass: true },
      usage,
    };
    expect(scenarioVerdict(result)).toEqual({ status: "pass" });
  });

  it("REQ-013/S-3/AC-1 names every failing scenario", () => {
    const result: ProbeResult = {
      toolCall: { pass: false, message: "no call of add" },
      streaming: { pass: true },
      structuredOutput: { pass: false, message: "invalid object" },
      usage,
    };
    const verdict = scenarioVerdict(result);
    expect(verdict.status).toBe("fail");
    expect(verdict).toHaveProperty("failing");
    expect([...(verdict as { failing: string[] }).failing].sort()).toEqual(["structuredOutput", "toolCall"]);
  });
});
