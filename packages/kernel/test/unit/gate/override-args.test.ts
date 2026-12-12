import { describe, expect, it } from "vitest";
import { parseReasonAndCause, planOverride, type OverrideInput } from "../../../src/gate/override.ts";
import type { GateRecord } from "../../../src/state/records.ts";

const PASSED: GateRecord = {
  at: "2026-12-07T09:00:00.000Z",
  level: "L0",
  stage: "specs",
  target: "REQ-010/S-1",
  result: "pass",
  problems: [],
  fingerprints: {},
  overridden: false,
};

function input(cause?: string): OverrideInput {
  return {
    records: [PASSED],
    stage: "specs",
    target: "REQ-010/S-1",
    reason: "A reason long enough",
    by: "Ada",
    level: "L1",
    at: "2026-12-07T10:00:00.000Z",
    ...(cause === undefined ? {} : { cause }),
  };
}

describe("REQ-018/S-6 the override's reason and cause", () => {
  it("REQ-018/S-6/AC-4 reads the reason and the cause in either order", () => {
    expect(parseReasonAndCause(["--reason", "Kernel bug fixed by hand", "--cause", "kernel"])).toEqual({
      reason: "Kernel bug fixed by hand",
      cause: "kernel",
    });
    expect(parseReasonAndCause(["--cause", "spec", "--reason", "AC-2 rewritten"])).toEqual({ reason: "AC-2 rewritten", cause: "spec" });
  });

  it("REQ-018/S-6/AC-4 any other arguments give nothing", () => {
    const cases: readonly (readonly string[])[] = [
      ["--reason", "x"],
      ["--reason", "x", "--cause"],
      ["--reason", "x", "--cause", "k", "extra"],
      ["--reason", "x", "--reason", "y"],
      ["--cause", "x", "--cause", "y"],
      ["--why", "x", "--cause", "k"],
      ["--reason", "x", "--because", "k"],
    ];
    for (const args of cases) {
      expect(parseReasonAndCause(args), args.join(" ")).toBeUndefined();
    }
  });

  it("REQ-018/S-6/AC-5 an invalid cause is refused even with a record and a long reason", () => {
    expect(planOverride(input("bug"))).toEqual({
      ok: false,
      problems: [{ code: "OVERRIDE_CAUSE", message: "the cause must be one of code, test, spec, environment, kernel", line: 1 }],
    });
  });

  it("REQ-018/S-6/AC-5 the cause is kept only when given", () => {
    const withCause = planOverride(input("kernel"));
    expect(withCause.ok && withCause.override.cause).toBe("kernel");
    const without = planOverride(input());
    expect(without.ok).toBe(true);
    expect(without.ok && Object.keys(without.override)).not.toContain("cause");
  });
});
