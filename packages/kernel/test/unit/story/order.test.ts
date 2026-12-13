import { describe, expect, it } from "vitest";
import { storyOrder } from "../../../src/story/order.ts";

interface Problem {
  readonly code: string;
  readonly message: string;
}

interface Order {
  readonly order: readonly string[];
  readonly problems: readonly Problem[];
}

function order(stories: { id: string; dependsOn: string[] }[]): Order {
  return storyOrder(stories) as Order;
}

describe("REQ-022/S-1 stories in dependency order", () => {
  it("REQ-022/S-1/AC-1 puts dependencies first, then the lowest story number", () => {
    const result = order([
      { id: "S-1", dependsOn: ["S-3"] },
      { id: "S-2", dependsOn: [] },
      { id: "S-3", dependsOn: [] },
      { id: "S-4", dependsOn: ["S-1", "S-2"] },
    ]);
    expect(result.order).toEqual(["S-2", "S-3", "S-1", "S-4"]);
    expect(result.problems).toEqual([]);
  });

  it("REQ-022/S-1/AC-1 compares story numbers as numbers, not text", () => {
    const result = order([
      { id: "S-10", dependsOn: [] },
      { id: "S-9", dependsOn: [] },
      { id: "S-2", dependsOn: [] },
    ]);
    expect(result.order).toEqual(["S-2", "S-9", "S-10"]);
    expect(result.problems).toEqual([]);
  });

  it("REQ-022/S-1/AC-1 a dependency on a story not in the list is DEPENDENCY_UNKNOWN naming both", () => {
    const result = order([
      { id: "S-1", dependsOn: [] },
      { id: "S-2", dependsOn: ["S-7"] },
    ]);
    expect(result.problems).toHaveLength(1);
    const problem = result.problems[0];
    expect(problem?.code).toBe("DEPENDENCY_UNKNOWN");
    expect(problem?.message).toContain("S-2");
    expect(problem?.message).toContain("S-7");
  });

  it("REQ-022/S-1/AC-2 leaves a cycle out of the order and names it once", () => {
    const result = order([
      { id: "S-1", dependsOn: ["S-2"] },
      { id: "S-2", dependsOn: ["S-1"] },
      { id: "S-3", dependsOn: [] },
    ]);
    expect(result.order).toEqual(["S-3"]);
    expect(result.problems).toHaveLength(1);
    const problem = result.problems[0];
    expect(problem?.code).toBe("STORY_CYCLE");
    expect(problem?.message).toMatch(/S-1\b.*S-2\b/);
  });

  it("REQ-022/S-1/AC-2 leaves out the stories that depend on a cycle and names the cycle in number order", () => {
    const result = order([
      { id: "S-1", dependsOn: [] },
      { id: "S-2", dependsOn: ["S-10"] },
      { id: "S-3", dependsOn: ["S-2"] },
      { id: "S-10", dependsOn: ["S-2"] },
    ]);
    expect(result.order).toEqual(["S-1"]);
    expect(result.problems).toHaveLength(1);
    const problem = result.problems[0];
    expect(problem?.code).toBe("STORY_CYCLE");
    expect(problem?.message).toMatch(/S-2\b.*S-10\b/);
    expect(problem?.message).not.toMatch(/S-3\b/);
  });
});
