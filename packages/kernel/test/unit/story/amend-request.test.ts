import { describe, expect, it } from "vitest";
import { staleSpecsTargets } from "../../../src/story/amend.ts";

const STORIES = ["S-1", "S-2", "S-3", "S-4"];

describe("REQ-028/S-4 the targets of a request amendment", () => {
  it("REQ-028/S-4/AC-1 returns the stories with no valid gate in number order, then the request", () => {
    const status = { "S-1": true, "S-2": false, "S-3": true, "S-4": false };
    expect(staleSpecsTargets({ request: "REQ-010", stories: STORIES, status })).toEqual(["REQ-010/S-2", "REQ-010/S-4", "REQ-010"]);
  });

  it("REQ-028/S-4/AC-1 returns the request alone when every story is valid, and every story then the request when none is", () => {
    const valid = { "S-1": true, "S-2": true, "S-3": true, "S-4": true };
    const stale = { "S-1": false, "S-2": false, "S-3": false, "S-4": false };
    expect(staleSpecsTargets({ request: "REQ-010", stories: STORIES, status: valid })).toEqual(["REQ-010"]);
    expect(staleSpecsTargets({ request: "REQ-010", stories: STORIES, status: stale })).toEqual([
      "REQ-010/S-1",
      "REQ-010/S-2",
      "REQ-010/S-3",
      "REQ-010/S-4",
      "REQ-010",
    ]);
  });
});
