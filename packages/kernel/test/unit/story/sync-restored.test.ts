import { describe, expect, it } from "vitest";
import { syncRestored } from "../../../src/story/sync.ts";

const GATES = ".factory/state/gates.jsonl";
const STEPS = ".factory/state/steps.jsonl";
const STORY = ".factory/requests/REQ-010/stories/S-1.md";
const A = '{"gate":"a"}\n';
const B = '{"gate":"b"}\n';
const C = '{"gate":"c"}\n';

describe("REQ-016/S-3 files written back after the sync", () => {
  it("REQ-016/S-3/AC-5 leaves the target's text in place when it extends or equals the local text", () => {
    expect(syncRestored({ [GATES]: A, [STORY]: "same\n" }, { [GATES]: A + B + C, [STORY]: "same\n" })).toEqual([]);
  });

  it("REQ-016/S-3/AC-5 writes back local text the target lacks or does not extend", () => {
    expect(syncRestored({ [STEPS]: A + B, [GATES]: A + B }, { [STEPS]: undefined, [GATES]: A })).toEqual([GATES, STEPS]);
  });
});
