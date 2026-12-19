import { describe, expect, it } from "vitest";
import { designReadinessProblem } from "../../../src/story/design.ts";

const DOSSIER = ".factory/requests/REQ-010/dossier";

describe("REQ-032/S-7 the problem a stage reports when the dossier is not ready", () => {
  it("REQ-032/S-7/AC-1 a ready dossier gives no problem", () => {
    expect(designReadinessProblem("REQ-010", { ready: true })).toBeNull();
  });

  it("REQ-032/S-7/AC-1 each reason gives BREAKDOWN_DESIGN_NOT_VALIDATED on the dossier with its own message", () => {
    const cases = [
      ["not-gated", "the dossier of REQ-010 has no valid passing design gate; run fx gate design REQ-010"],
      ["not-validated", "the dossier of REQ-010 is not validated; run fx design validate REQ-010"],
      ["stale", "the validation of the dossier of REQ-010 is out of date; run fx design validate REQ-010"],
    ] as const;
    for (const [reason, message] of cases) {
      expect(designReadinessProblem("REQ-010", { ready: false, reason }), reason).toEqual({
        path: DOSSIER,
        line: 1,
        code: "BREAKDOWN_DESIGN_NOT_VALIDATED",
        message,
      });
    }
  });
});
