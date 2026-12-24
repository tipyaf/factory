import { describe, expect, it } from "vitest";
import { REQUEST_LIMITS, takeRequest } from "../../../src/rules/limits.ts";

describe("REQ-060/S-1 limits", () => {
  it("REQ-060/S-1/AC-3 at most 600 requests are accepted in any 60 seconds, and a refused one is not counted", () => {
    expect(REQUEST_LIMITS).toEqual({ perMinute: 600, urlLength: 2048 });

    // 600 requests, one each 10 ms: the oldest at 0, the 600th at 5990.
    let times: Parameters<typeof takeRequest>[0] = [];
    for (let index = 0; index < 600; index += 1) {
      const taken = takeRequest(times, index * 10);
      expect(taken.ok, `request ${String(index + 1)}`).toBe(true);
      times = taken.times;
    }
    for (const [now, retryAfter] of [[6000, 54], [6700, 54], [59_999, 1]] as const) {
      const refused = takeRequest(times, now);
      expect(refused, String(now)).toMatchObject({ ok: false, retryAfter });
      expect(refused.times, String(now)).toHaveLength(600);
      times = refused.times;
    }

    // Only the oldest has left: one is accepted, the next waits for the second oldest.
    const again = takeRequest(times, 60_000);
    expect(again.ok).toBe(true);
    expect(takeRequest(again.times, 60_005)).toMatchObject({ ok: false, retryAfter: 1 });
    expect(takeRequest(again.times, 60_010).ok).toBe(true);
  });
});
