import { describe, expect, it } from "vitest";
import { DISCARD_REASONS, expiredCopies, keptRef, verifyStep } from "../../../src/story/steps.ts";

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

  it("REQ-004/S-7 the five latest copies of a story stay, the one just made among them", () => {
    const refs = [1, 2, 3, 4, 5, 6, 7].map((day) => keptRef("REQ-010/S-1", `2027-01-0${String(day)}T12:00:00.000Z`, "0123456789abcdef"));
    expect(refs[0]).toBe("refs/fx/discarded/REQ-010-S-1/20270101T120000000Z-0123456789ab");
    expect(keptRef("REQ-010/S-1", "2027-01-01T12:00:00.000Z", "0123456789abcdef", "step")).toBe("refs/fx/discarded/REQ-010-S-1-step/20270101T120000000Z-0123456789ab");
    expect(expiredCopies([refs[6], refs[0], refs[3], refs[1], refs[2], refs[5], refs[4]].map(String), String(refs[6]))).toEqual([refs[1], refs[0]]);
    // A clock set back: the new copy has the oldest name.
    expect(expiredCopies(refs.slice(0, 6), String(refs[0]))).toEqual([refs[1]]);
    expect(expiredCopies(refs.slice(0, 5), String(refs[4]))).toEqual([]);
  });
});
