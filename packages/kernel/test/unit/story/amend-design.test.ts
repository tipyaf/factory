import { describe, expect, it } from "vitest";
import type { GateRecord } from "../../../src/state/records.ts";
import { amendLines, amendSteps } from "../../../src/story/amend.ts";

const DOSSIER = ".factory/requests/REQ-010/dossier";
const FILES = [
  ".factory/requests/REQ-010/request.md",
  `${DOSSIER}/domain.md`,
  `${DOSSIER}/decisions.md`,
  `${DOSSIER}/questions.md`,
  `${DOSSIER}/answers.md`,
  ".factory/requests/REQ-010/checklists/design.yaml",
];

function designRecord(result: "pass" | "fail"): GateRecord {
  return {
    at: "2026-12-19T10:00:00.000Z",
    level: "L0",
    stage: "design",
    target: "REQ-010",
    result,
    problems: result === "pass" ? [] : [{ path: `${DOSSIER}/domain.md`, line: 1, code: "VERIFIER_REFUSED", message: "english: domain.md is in French" }],
    fingerprints: {},
    overridden: false,
  };
}

describe("REQ-032/S-6 the amendment learns the dossier", () => {
  it("REQ-032/S-6/AC-1 amendSteps puts a stale dossier first, and an absent one adds no step", () => {
    expect(amendSteps({ request: "REQ-010", stories: ["S-1"], status: { "S-1": false }, design: "stale", breakdown: "stale", plan: "stale" })).toEqual([
      { stage: "design", target: "REQ-010" },
      { stage: "breakdown", target: "REQ-010" },
      { stage: "architecture", target: "REQ-010" },
      { stage: "specs", target: "REQ-010/S-1" },
      { stage: "specs", target: "REQ-010" },
    ]);
    expect(amendSteps({ request: "REQ-010", stories: ["S-1"], status: { "S-1": true }, design: "stale", breakdown: "valid", plan: "valid" })).toEqual([
      { stage: "design", target: "REQ-010" },
      { stage: "specs", target: "REQ-010" },
    ]);
    expect(amendSteps({ request: "REQ-010", stories: [], status: {}, design: "absent", breakdown: "absent", plan: "absent" })).toEqual([]);
    expect(amendSteps({ request: "REQ-010", stories: [], status: {}, design: "stale", breakdown: "absent", plan: "absent" })).toEqual([
      { stage: "design", target: "REQ-010" },
    ]);
  });

  it("REQ-032/S-6/AC-1 amendLines gives a gate line per record and the amended line only when the amendment was accepted", () => {
    expect(amendLines("REQ-010", { ok: true, gates: [designRecord("pass")], files: FILES, regated: ["design"] })).toEqual([
      "gate design REQ-010: pass",
      "amended REQ-010: 6 files, re-gated design",
    ]);
    expect(amendLines("REQ-010", { ok: false, gates: [designRecord("fail")], files: FILES, regated: [] })).toEqual(["gate design REQ-010: fail"]);
  });
});
