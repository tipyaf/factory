import { describe, expect, it } from "vitest";
import { isInfraFailure } from "../../../src/story/retry-policy.ts";

describe("REQ-035/S-4 a context stop is not an infrastructure failure", () => {
  it("REQ-035/S-4/AC-8 a stopped run is not an infrastructure failure, the same run without the stop is", () => {
    const stopped = { ok: true, status: "incomplete", exitCode: 143, stoppedFor: "context" } as const;
    const cut = { ok: true, status: "incomplete", exitCode: 143 } as const;
    expect(isInfraFailure(stopped)).toBe(false);
    expect(isInfraFailure(cut)).toBe(true);
  });
});
