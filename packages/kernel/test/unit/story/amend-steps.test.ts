import { describe, expect, it } from "vitest";
import { amendSteps } from "../../../src/story/amend.ts";

const STORIES = ["S-1", "S-2", "S-3"];
const VALID = { "S-1": true, "S-2": true, "S-3": true };

describe("REQ-030/S-6 the steps of an amendment", () => {
  it("REQ-030/S-6/AC-1 puts a stale plan first, then the stale stories in number order, then the request", () => {
    expect(amendSteps({ request: "REQ-010", stories: STORIES, status: { "S-1": true, "S-2": false, "S-3": true }, plan: "absent" })).toEqual([
      { stage: "specs", target: "REQ-010/S-2" },
      { stage: "specs", target: "REQ-010" },
    ]);
    expect(amendSteps({ request: "REQ-010", stories: STORIES, status: { "S-1": true, "S-2": false, "S-3": false }, plan: "stale" })).toEqual([
      { stage: "architecture", target: "REQ-010" },
      { stage: "specs", target: "REQ-010/S-2" },
      { stage: "specs", target: "REQ-010/S-3" },
      { stage: "specs", target: "REQ-010" },
    ]);
    expect(amendSteps({ request: "REQ-010", stories: STORIES, status: VALID, plan: "valid" })).toEqual([{ stage: "specs", target: "REQ-010" }]);
    expect(amendSteps({ request: "REQ-010", stories: STORIES, status: VALID, plan: "stale" })).toEqual([
      { stage: "architecture", target: "REQ-010" },
      { stage: "specs", target: "REQ-010" },
    ]);
  });

  it("REQ-030/S-6/AC-1 a request with no story gets no request gate: the stale plan alone, or no step", () => {
    expect(amendSteps({ request: "REQ-010", stories: [], status: {}, plan: "stale" })).toEqual([{ stage: "architecture", target: "REQ-010" }]);
    expect(amendSteps({ request: "REQ-010", stories: [], status: {}, plan: "absent" })).toEqual([]);
  });
});

describe("REQ-031/S-5 the steps of an amendment with a breakdown", () => {
  it("REQ-031/S-5/AC-1 puts a stale breakdown first, then a stale plan, the stale stories in number order and the request", () => {
    expect(
      amendSteps({ request: "REQ-010", stories: STORIES, status: { "S-1": true, "S-2": false, "S-3": true }, breakdown: "stale", plan: "stale" }),
    ).toEqual([
      { stage: "breakdown", target: "REQ-010" },
      { stage: "architecture", target: "REQ-010" },
      { stage: "specs", target: "REQ-010/S-2" },
      { stage: "specs", target: "REQ-010" },
    ]);
    expect(
      amendSteps({ request: "REQ-010", stories: STORIES, status: { "S-1": true, "S-2": false, "S-3": false }, breakdown: "valid", plan: "stale" }),
    ).toEqual([
      { stage: "architecture", target: "REQ-010" },
      { stage: "specs", target: "REQ-010/S-2" },
      { stage: "specs", target: "REQ-010/S-3" },
      { stage: "specs", target: "REQ-010" },
    ]);
    expect(amendSteps({ request: "REQ-010", stories: STORIES, status: VALID, breakdown: "stale", plan: "absent" })).toEqual([
      { stage: "breakdown", target: "REQ-010" },
      { stage: "specs", target: "REQ-010" },
    ]);
    expect(amendSteps({ request: "REQ-010", stories: STORIES, status: VALID, breakdown: "valid", plan: "valid" })).toEqual([
      { stage: "specs", target: "REQ-010" },
    ]);
  });

  it("REQ-031/S-5/AC-1 a request with no story gets no request gate: the stale breakdown alone, the stale plan alone, or no step", () => {
    expect(amendSteps({ request: "REQ-010", stories: [], status: {}, breakdown: "stale", plan: "absent" })).toEqual([
      { stage: "breakdown", target: "REQ-010" },
    ]);
    expect(amendSteps({ request: "REQ-010", stories: [], status: {}, breakdown: "absent", plan: "stale" })).toEqual([
      { stage: "architecture", target: "REQ-010" },
    ]);
    expect(amendSteps({ request: "REQ-010", stories: [], status: {}, breakdown: "absent", plan: "absent" })).toEqual([]);
  });
});
