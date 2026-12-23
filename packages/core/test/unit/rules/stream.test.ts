import { describe, expect, it } from "vitest";
import { STREAM_LIMITS, streamStep } from "../../../src/rules/stream.ts";

const EPOCH = "a".repeat(32);
const OTHER = "b".repeat(32);

describe("REQ-060/S-4 stream", () => {
  it("REQ-060/S-4/AC-1 one rule decides ready, reset, events and wait", () => {
    expect(STREAM_LIMITS).toEqual({ streams: 5, replay: 1000, page: 100, pollMs: 1000, heartbeatMs: 15_000, idleMs: 60_000 });

    const full = { epoch: EPOCH, last: 5000, floor: 100 };
    expect(streamStep(null, full)).toBe("ready");
    // Only the epoch is wrong: the same number in the epoch of the copy is `wait`.
    expect(streamStep({ epoch: OTHER, n: 5000 }, full)).toBe("reset");

    const cases = [
      [full, { 5001: "reset", 99: "reset", 3999: "reset", 4000: "events", 5000: "wait" }],
      [{ epoch: EPOCH, last: 50, floor: 40 }, { 39: "reset", 40: "events", 50: "wait" }],
      [{ epoch: EPOCH, last: 5000, floor: 5000 }, { 4999: "reset", 5000: "wait" }],
    ] as const;
    for (const [state, steps] of cases) {
      for (const [n, step] of Object.entries(steps)) {
        expect(streamStep({ epoch: EPOCH, n: Number(n) }, state), `${n} of ${JSON.stringify(state)}`).toBe(step);
      }
    }
  });
});
