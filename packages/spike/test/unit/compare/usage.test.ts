import { describe, expect, it } from "vitest";
import { compareUsage, type Usage } from "../../../src/compare/usage.ts";

describe("compareUsage", () => {
  it("REQ-013/S-1/AC-1 judges each category against the engine's own usage", () => {
    const library: Usage = { input: 10, cacheWrite: null, cacheRead: 5, output: 7 };
    const engine: Usage = { input: 10, cacheWrite: 200, cacheRead: 6, output: null };
    const result = compareUsage(library, engine);
    expect(result.input.status).toBe("match");
    expect(result.cacheWrite.status).toBe("missing");
    expect(result.cacheRead).toMatchObject({ status: "mismatch", library: 5, engine: 6 });
    expect(result.output.status).toBe("absent");
    expect(result.ok).toBe(false);
  });

  it("REQ-013/S-1/AC-1 is not ok when the only problem is a category the library leaves unknown", () => {
    const library: Usage = { input: 10, cacheWrite: null, cacheRead: 5, output: 7 };
    const engine: Usage = { input: 10, cacheWrite: 200, cacheRead: 5, output: 7 };
    const result = compareUsage(library, engine);
    expect(result.cacheWrite.status).toBe("missing");
    expect(result.ok).toBe(false);
  });

  it("REQ-013/S-1/AC-1 is not ok when the only problem is a category whose numbers differ", () => {
    const library: Usage = { input: 10, cacheWrite: 200, cacheRead: 5, output: 7 };
    const engine: Usage = { input: 10, cacheWrite: 200, cacheRead: 6, output: 7 };
    const result = compareUsage(library, engine);
    expect(result.cacheRead).toMatchObject({ status: "mismatch", library: 5, engine: 6 });
    expect(result.ok).toBe(false);
  });

  it("REQ-013/S-1/AC-2 matches every category and is ok when both usages are equal", () => {
    const usage: Usage = { input: 12, cacheWrite: 300, cacheRead: 40, output: 9 };
    const result = compareUsage(usage, { ...usage });
    expect([result.input.status, result.cacheWrite.status, result.cacheRead.status, result.output.status]).toEqual([
      "match",
      "match",
      "match",
      "match",
    ]);
    expect(result.ok).toBe(true);
  });

  it("REQ-013/S-1/AC-2 stays ok when the engine leaves a category unknown", () => {
    const library: Usage = { input: 12, cacheWrite: 300, cacheRead: 40, output: 9 };
    const engine: Usage = { input: 12, cacheWrite: 300, cacheRead: 40, output: null };
    const result = compareUsage(library, engine);
    expect(result.output.status).toBe("absent");
    expect(result.ok).toBe(true);
  });
});
