import { describe, expect, it } from "vitest";
import { readCostCaps } from "../../../src/story/config.ts";

function project(caps: readonly string[] | null): string {
  return ["format: 1", "project:", "  id: demo", ...(caps === null ? [] : ["cost_caps:", ...caps]), ""].join("\n");
}

describe("REQ-014/S-1 cost cap settings", () => {
  it("REQ-014/S-1/AC-1 reads both caps", () => {
    const result = readCostCaps(project(["  story: 5", "  request: 40.5"]));
    expect(result.problems).toEqual([]);
    expect({ story: result.story, request: result.request }).toEqual({ story: 5, request: 40.5 });
  });

  it("REQ-014/S-1/AC-2 an absent cap is null", () => {
    const none = readCostCaps(project(null));
    expect(none.problems).toEqual([]);
    expect({ story: none.story, request: none.request }).toEqual({ story: null, request: null });
    const storyOnly = readCostCaps(project(["  story: 2"]));
    expect(storyOnly.problems).toEqual([]);
    expect({ story: storyOnly.story, request: storyOnly.request }).toEqual({ story: 2, request: null });
  });

  it("REQ-014/S-1/AC-3 refuses a cap that is not a number greater than 0", () => {
    const result = readCostCaps(project(["  story: 0", '  request: "lots"']));
    expect(result.problems.map((item) => item.code)).toEqual(["COST_CAP_INVALID", "COST_CAP_INVALID"]);
    expect(result.problems.some((item) => item.message.includes("cost_caps.story"))).toBe(true);
    expect(result.problems.some((item) => item.message.includes("cost_caps.request"))).toBe(true);
    expect({ story: result.story, request: result.request }).toEqual({ story: null, request: null });
  });
});
