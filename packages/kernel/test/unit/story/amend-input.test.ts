import { describe, expect, it } from "vitest";
import { amendAccepted, amendedFiles, checkAmendInput } from "../../../src/story/amend.ts";
import type { Problem } from "../../../src/spec/read.ts";

const STORY = ".factory/requests/REQ-010/stories/S-1.md";
const SPECS = ".factory/requests/REQ-010/checklists/specs-S-1.yaml";
const BUILD = ".factory/requests/REQ-010/checklists/build-S-1.yaml";
const OTHER = ".factory/requests/REQ-0100/stories/S-1.md";
const SOURCE = "packages/kernel/src/index.ts";
const REASON = "AC-1 held before any code";

function codes(problems: readonly Problem[]): string[] {
  return problems.map((item) => item.code);
}

describe("REQ-016/S-3 amend input", () => {
  it("REQ-016/S-3/AC-2 keeps the changed files of the request folder, build checklists left out", () => {
    expect(amendedFiles([SOURCE, STORY, BUILD, OTHER, SPECS], "REQ-010")).toEqual([SPECS, STORY]);
  });

  it("REQ-016/S-3/AC-2 accepts a reason of 10 characters once trimmed and refuses 9", () => {
    expect(checkAmendInput(REASON, [STORY])).toEqual([]);
    expect(checkAmendInput("  0123456789  ", [STORY])).toEqual([]);
    expect(codes(checkAmendInput("  012345678  ", [STORY]))).toEqual(["AMEND_REASON"]);
  });

  it("REQ-016/S-3/AC-2 refuses an amendment with no file", () => {
    expect(codes(checkAmendInput(REASON, []))).toEqual(["AMEND_NOTHING"]);
    expect(codes(checkAmendInput(REASON, amendedFiles([BUILD, SOURCE], "REQ-010")))).toEqual(["AMEND_NOTHING"]);
  });
});

describe("REQ-016/S-3 amend commit decision", () => {
  const targets = ["REQ-010/S-1", "REQ-010/S-2"];
  const pass = { result: "pass" };
  const fail = { result: "fail" };
  const broken: Problem = { code: "AC_STRUCTURE", message: "AC-1 has no When line", line: 1 };

  it("REQ-016/S-3/AC-5 commits when no problem was found and every target's gate passed", () => {
    expect(amendAccepted({ problems: [], targets, gates: [pass, pass] })).toBe(true);
  });

  it("REQ-016/S-3/AC-5 refuses on a problem, a failed gate or a target without a gate", () => {
    expect(amendAccepted({ problems: [broken], targets, gates: [pass, pass] })).toBe(false);
    expect(amendAccepted({ problems: [], targets, gates: [pass, fail] })).toBe(false);
    expect(amendAccepted({ problems: [], targets, gates: [pass] })).toBe(false);
  });
});
