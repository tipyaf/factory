import { describe, expect, it } from "vitest";
import { DISCARD_REASONS, verifyStep } from "../../../src/story/steps.ts";

describe("REQ-025/S-3 the verify and discard records", () => {
  it("REQ-025/S-3/AC-1 verifyStep builds the verify record of a verifier run", () => {
    const record = verifyStep({ at: "2026-12-13T12:00:01.000Z", level: "L1", target: "REQ-010/S-1", runId: "run-20261213T120000000Z-0000", stage: "specs", result: "fail" });
    expect(record).toStrictEqual({
      at: "2026-12-13T12:00:01.000Z",
      level: "L1",
      target: "REQ-010/S-1",
      step: "verify",
      run_id: "run-20261213T120000000Z-0000",
      stage: "specs",
      result: "fail",
    });
  });

  it("REQ-025/S-3/AC-1 DISCARD_REASONS names the interrupted run and the failed round", () => {
    expect(DISCARD_REASONS.interrupted).toBe("leftovers of an interrupted run");
    expect(DISCARD_REASONS.failedRound).toBe("the review commit of a fix round taken back");
  });
});
