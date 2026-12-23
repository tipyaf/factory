import { describe, expect, it } from "vitest";
import { blockedStories } from "../../../src/story/order.ts";
import { awakeTime, limitStop } from "../../../src/story/run-limits.ts";

function problems(...codes: readonly string[]): { code: string; message: string; line: number }[] {
  return codes.map((code) => ({ code, message: code, line: 1 }));
}

describe("REQ-061/S-1 limits of a run", () => {
  it("REQ-061/S-1/AC-2 counts the time awake: a long gap counts five seconds and a negative one nothing", () => {
    expect([1000, 3_600_000, -50].map((gap) => awakeTime(1000, gap))).toEqual([2000, 6000, 1000]);
  });

  it("REQ-061/S-1/AC-2 a stop is a limit stop only when every problem is a limit", () => {
    const lists = [problems(), problems("RUN_TIME_LIMIT"), problems("RUN_OUTPUT_LIMIT", "AGENT_PROCESS_LEFT")];
    expect(lists.map((list) => limitStop(list))).toEqual([false, true, false]);
  });

  it("REQ-061/S-1/AC-2 blocks the direct and indirect dependants of a stopped story only", () => {
    const stories = [
      { id: "S-1", dependsOn: [] },
      { id: "S-2", dependsOn: ["S-1"] },
      { id: "S-3", dependsOn: ["S-2"] },
      { id: "S-4", dependsOn: [] },
    ];
    expect(blockedStories(stories, ["S-1"])).toEqual([
      { id: "S-2", after: "S-1" },
      { id: "S-3", after: "S-1" },
    ]);
  });
});
