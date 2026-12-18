import { describe, expect, it } from "vitest";
import { applyVerdict } from "../../../src/gate/verdict.ts";
import type { GateRecord } from "../../../src/state/records.ts";

const REQ = ".factory/requests/REQ-010";
const REASON = "S-2 does not deliver N-2";

const ENTRIES = [
  { id: "stories-sized", verdict: "pass" as const },
  { id: "mapping-faithful", verdict: "refuse" as const, reason: REASON },
];

function passing(stage: GateRecord["stage"], target: string): GateRecord {
  return {
    at: "2026-12-18T10:00:00.000Z",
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

describe("REQ-031/S-3 a refusal is reported on the breakdown", () => {
  it("REQ-031/S-3/AC-2 a refused item fails a breakdown record on breakdown.md", () => {
    const record = applyVerdict(passing("breakdown", "REQ-010"), ENTRIES, "run-1");
    expect(record.result).toBe("fail");
    expect(record.verifier.run_id).toBe("run-1");
    const refused = record.problems.filter((problem) => problem.code === "VERIFIER_REFUSED");
    expect(refused).toEqual([{ path: `${REQ}/breakdown.md`, line: 1, code: "VERIFIER_REFUSED", message: `mapping-faithful: ${REASON}` }]);
  });

  it("REQ-031/S-3/AC-2 a specs record keeps request.md for a request and the story file for a story", () => {
    expect(refusedPaths(applyVerdict(passing("breakdown", "REQ-010"), ENTRIES, "run-1"))).toEqual([`${REQ}/breakdown.md`]);
    expect(refusedPaths(applyVerdict(passing("specs", "REQ-010"), ENTRIES, "run-1"))).toEqual([`${REQ}/request.md`]);
    expect(refusedPaths(applyVerdict(passing("specs", "REQ-010/S-1"), ENTRIES, "run-1"))).toEqual([`${REQ}/stories/S-1.md`]);
  });
});
