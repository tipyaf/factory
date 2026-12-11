import { describe, expect, it } from "vitest";
import { amendTargets } from "../../../src/story/amend.ts";

const STORIES = [
  { id: "S-1", dependsOn: [] },
  { id: "S-2", dependsOn: ["S-1"] },
  { id: "S-3", dependsOn: ["S-2"] },
  { id: "S-4", dependsOn: [] },
];

function ids(stories: readonly { id: string; dependsOn: readonly string[] }[], target: string): string[] {
  const result: readonly unknown[] = amendTargets(stories, target);
  return result.map((item) => (typeof item === "string" ? item : (item as { id: string }).id));
}

describe("REQ-016/S-3 amend targets", () => {
  it("REQ-016/S-3/AC-1 returns the target then its direct and indirect dependents", () => {
    expect(ids(STORIES, "S-1")).toEqual(["S-1", "S-2", "S-3"]);
  });

  it("REQ-016/S-3/AC-1 returns the target alone when nothing depends on it", () => {
    expect(ids(STORIES, "S-4")).toEqual(["S-4"]);
  });

  it("REQ-016/S-3/AC-1 orders the targets by story number", () => {
    const stories = [
      { id: "S-10", dependsOn: ["S-1"] },
      { id: "S-2", dependsOn: ["S-10"] },
      { id: "S-1", dependsOn: [] },
    ];
    expect(ids(stories, "S-1")).toEqual(["S-1", "S-2", "S-10"]);
  });
});
