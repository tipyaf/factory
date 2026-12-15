import { describe, expect, it } from "vitest";
import { applyVerdict } from "../../../src/gate/verdict.ts";
import type { GateRecord } from "../../../src/state/records.ts";

const REQ = ".factory/requests/REQ-010";
const REASON = "no shape for parse";

const ENTRIES = [
  { id: "stories-mapped", verdict: "pass" as const },
  { id: "interfaces-defined", verdict: "refuse" as const, reason: REASON },
];

function passing(stage: GateRecord["stage"], target: string): GateRecord {
  return {
    at: "2026-12-15T10:00:00.000Z",
    level: "L0",
    stage,
    target,
    result: "pass",
    problems: [],
    fingerprints: { [`${REQ}/request.md`]: "abc" },
    overridden: false,
  };
}

function refusedPaths(record: GateRecord): (string | undefined)[] {
  return record.problems.filter((problem) => problem.code === "VERIFIER_REFUSED").map((problem) => problem.path);
}

describe("REQ-030/S-3 a refusal is reported on the plan", () => {
  it("REQ-030/S-3/AC-2 a refused item fails an architecture record on architecture.md, a specs record on request.md or the story file", () => {
    const record = applyVerdict(passing("architecture", "REQ-010"), ENTRIES, "run-1");
    expect(record.result).toBe("fail");
    expect(record.verifier.run_id).toBe("run-1");
    const refused = record.problems.filter((problem) => problem.code === "VERIFIER_REFUSED");
    expect(refused).toEqual([{ path: `${REQ}/architecture.md`, line: 1, code: "VERIFIER_REFUSED", message: `interfaces-defined: ${REASON}` }]);
    expect(refusedPaths(applyVerdict(passing("specs", "REQ-010"), ENTRIES, "run-1"))).toEqual([`${REQ}/request.md`]);
    expect(refusedPaths(applyVerdict(passing("specs", "REQ-010/S-1"), ENTRIES, "run-1"))).toEqual([`${REQ}/stories/S-1.md`]);
  });
});
