import { describe, expect, it } from "vitest";
import { pausedUntil } from "../../../src/story/run.ts";
import type { StepRecord } from "../../../src/story/steps.ts";

const T = "REQ-010/S-1";
const UNTIL = "2026-12-08T10:00:00.000Z";

const STEPS: StepRecord[] = [
  { at: "2026-12-08T08:00:00.000Z", level: "L1", target: T, step: "started" },
  { at: "2026-12-08T08:30:00.000Z", level: "L1", target: T, step: "paused", until: UNTIL },
];

describe("REQ-015/S-1 paused until the reset time", () => {
  it("REQ-015/S-1/AC-2 a story is paused before its reset time", () => {
    expect(pausedUntil(STEPS, T, "2026-12-08T09:00:00.000Z")).toBe(UNTIL);
  });

  it("REQ-015/S-1/AC-2 a story is no longer paused after its reset time", () => {
    expect(pausedUntil(STEPS, T, "2026-12-08T10:00:01.000Z")).toBeUndefined();
  });

  it("REQ-015/S-1/AC-2 a story is no longer paused at its reset time", () => {
    expect(pausedUntil(STEPS, T, UNTIL)).toBeUndefined();
  });
});
