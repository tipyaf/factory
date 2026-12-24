import { describe, expect, it } from "vitest";
import { gateStatus, notNeededStatus } from "../../../src/check/box-ci.ts";

const MAIN = "0123456789abcdef0123456789abcdef01234567";
const PASSED = ["success", "success", "success", "success"] as const;
const TWO_FAILED = ["success", "failure", "success", "failure"] as const;

const gate = (state: "failure" | "success", description: string) => ({ state, context: "factory-box/gate", description });

describe("REQ-067/S-3 the statuses of a run that leaves checks out", () => {
  it("REQ-067/S-3/AC-1 a check that is not needed is a success with its reason", () => {
    expect(notNeededStatus("test-box", "only documents changed")).toEqual({
      state: "success",
      context: "factory-box/test-box",
      description: "not needed: only documents changed",
    });
  });

  it("REQ-067/S-3/AC-1 the gate names the checks that were not needed, and keeps its texts of today when there are none", () => {
    expect(gateStatus(PASSED, MAIN, 3)).toEqual(gate("success", "4 checks passed, 3 not needed on main 0123456"));
    expect(gateStatus(TWO_FAILED, MAIN, 3)).toEqual(gate("failure", "2 of 4 checks failed, 3 not needed on main 0123456"));
    for (const [passed, failed] of [
      [gateStatus(PASSED, MAIN), gateStatus(TWO_FAILED, MAIN)],
      [gateStatus(PASSED, MAIN, 0), gateStatus(TWO_FAILED, MAIN, 0)],
    ] as const) {
      expect(passed).toEqual(gate("success", "4 checks passed on main 0123456"));
      expect(failed).toEqual(gate("failure", "2 of 4 checks failed on main 0123456"));
    }
  });
});
