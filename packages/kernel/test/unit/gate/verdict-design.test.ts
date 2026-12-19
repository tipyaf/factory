import { describe, expect, it } from "vitest";
import { applyVerdict } from "../../../src/gate/verdict.ts";
import type { GateRecord } from "../../../src/state/records.ts";

const REQ = ".factory/requests/REQ-010";
const REASON = "D-1 contradicts CODE-002";

const ENTRIES = [
  { id: "request-faithful", verdict: "pass" as const },
  { id: "rules-respected", verdict: "refuse" as const, reason: REASON },
  { id: "english", verdict: "pass" as const },
];

function passing(stage: GateRecord["stage"], target: string): GateRecord {
  return {
    at: "2026-12-19T10:00:00.000Z",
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

describe("REQ-032/S-3 a refusal is reported on the dossier", () => {
  it("REQ-032/S-3/AC-2 a refused item fails a design record on dossier/domain.md", () => {
    const record = applyVerdict(passing("design", "REQ-010"), ENTRIES, "run-1");
    expect(record.result).toBe("fail");
    expect(record.verifier.run_id).toBe("run-1");
    const refused = record.problems.filter((problem) => problem.code === "VERIFIER_REFUSED");
    expect(refused).toEqual([{ path: `${REQ}/dossier/domain.md`, line: 1, code: "VERIFIER_REFUSED", message: `rules-respected: ${REASON}` }]);
  });

  it("REQ-032/S-3/AC-2 a specs record keeps request.md for a request and the story file for a story", () => {
    expect(refusedPaths(applyVerdict(passing("design", "REQ-010"), ENTRIES, "run-1"))).toEqual([`${REQ}/dossier/domain.md`]);
    expect(refusedPaths(applyVerdict(passing("specs", "REQ-010"), ENTRIES, "run-1"))).toEqual([`${REQ}/request.md`]);
    expect(refusedPaths(applyVerdict(passing("specs", "REQ-010/S-1"), ENTRIES, "run-1"))).toEqual([`${REQ}/stories/S-1.md`]);
  });
});
