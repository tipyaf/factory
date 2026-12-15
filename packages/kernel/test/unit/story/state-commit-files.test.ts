import { describe, expect, it } from "vitest";
import { stateCommitFiles } from "../../../src/story/land.ts";

const T = "REQ-010/S-1";
const CHECKLIST = ".factory/requests/REQ-010/checklists/build-S-1.yaml";

describe("REQ-006/S-6 state records committed with the landing", () => {
  it("REQ-006/S-6/AC-1 returns the state records, sorted, then the target's build checklist", () => {
    const existing = [".factory/state/steps.jsonl", ".factory/state/gates.jsonl", ".factory/state/raw/run-1.jsonl", CHECKLIST];
    expect(stateCommitFiles(T, existing)).toEqual([".factory/state/gates.jsonl", ".factory/state/steps.jsonl", CHECKLIST]);
  });

  it("REQ-006/S-6/AC-1 leaves out raw logs, other files and other targets' checklists", () => {
    const existing = [
      ".factory/state/raw/run-2.jsonl",
      ".factory/state/notes.txt",
      ".factory/state/sub/runs.jsonl",
      ".factory/state/later.jsonl",
      ".factory/requests/REQ-010/checklists/build-S-2.yaml",
      ".factory/requests/REQ-010/checklists/specs-S-1.yaml",
      ".factory/requests/REQ-011/checklists/build-S-1.yaml",
      "packages/kernel/src/math.ts",
    ];
    expect(stateCommitFiles(T, existing)).toEqual([".factory/state/later.jsonl"]);
  });
});
