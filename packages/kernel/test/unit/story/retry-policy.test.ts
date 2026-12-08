import { describe, expect, it } from "vitest";
import { infraRetry } from "../../../src/story/retry-policy.ts";

const DELAYS = [1000, 4000, 16000];

describe("REQ-012/S-3 infrastructure retry policy", () => {
  it("REQ-012/S-3/AC-1 retries an infrastructure failure, then gives up", () => {
    const failure = { exitCode: 1, status: "error", delays: DELAYS };
    expect(infraRetry({ ...failure, tries: 1 })).toEqual({ retry: true, delayMs: 1000 });
    expect(infraRetry({ ...failure, tries: 3 })).toEqual({ retry: true, delayMs: 16000 });
    expect(infraRetry({ ...failure, tries: 4 })).toEqual({ retry: false });
  });

  it("REQ-012/S-3/AC-2 other runs are not retried", () => {
    expect(infraRetry({ exitCode: 0, status: "error", tries: 1, delays: DELAYS })).toEqual({ retry: false });
    expect(infraRetry({ exitCode: 1, status: "success", tries: 1, delays: DELAYS })).toEqual({ retry: false });
  });
});
