import { describe, expect, it } from "vitest";
import { checkChecklistText } from "../../../src/gate/checklist.ts";
import { REQUIRED_ITEMS } from "../../../src/gate/required-items.ts";
import type { Problem } from "../../../src/spec/read.ts";

const STORY = ".factory/requests/REQ-003/stories/S-2.md";

function item(id: string, state = "covered", extra = `anchor: ${STORY}#S-2`): string[] {
  return [`  - id: ${id}`, `    state: ${state}`, `    ${extra}`];
}

function checklist(items: readonly string[][], stage = "specs", target = "REQ-003/S-2"): string {
  return ["format: 1", `stage: ${stage}`, `target: ${target}`, "items:", ...items.flat()].join("\n");
}

const SPECS_ITEMS = ["behaviour-described", "ac-verifiable", "rules-listed", "files-predicted"];

function brief(problems: readonly Problem[]): string[] {
  return problems.map((problem) => `${String(problem.line)} ${problem.code}`);
}

describe("REQ-003/S-1 read a checklist against the required items", () => {
  it("REQ-003/S-1/AC-1 a complete checklist has no problems", () => {
    const result = checkChecklistText(checklist(SPECS_ITEMS.map((id) => item(id))));
    expect(result.problems).toEqual([]);
    expect(result.checklist?.stage).toBe("specs");
    expect(result.checklist?.target).toBe("REQ-003/S-2");
    expect(result.checklist?.items.map((entry) => [entry.id, entry.state, entry.anchor, entry.line])).toEqual([
      ["behaviour-described", "covered", `${STORY}#S-2`, 5],
      ["ac-verifiable", "covered", `${STORY}#S-2`, 8],
      ["rules-listed", "covered", `${STORY}#S-2`, 11],
      ["files-predicted", "covered", `${STORY}#S-2`, 14],
    ]);
  });

  it("REQ-003/S-1/AC-1 the required items are defined for specs and build", () => {
    expect(REQUIRED_ITEMS).toEqual({
      specs: ["behaviour-described", "ac-verifiable", "rules-listed", "files-predicted"],
      build: ["red-gate-passed", "tests-intact", "commit-order", "story-tests-green", "typecheck-lint-clean"],
    });
    const build = checkChecklistText(checklist(REQUIRED_ITEMS.build.map((id) => item(id)), "build"));
    expect(build.problems).toEqual([]);
  });

  it("REQ-003/S-1/AC-2 a missing required item", () => {
    const result = checkChecklistText(checklist(SPECS_ITEMS.filter((id) => id !== "rules-listed").map((id) => item(id))));
    expect(brief(result.problems)).toEqual(["4 CHECKLIST_ITEM_MISSING"]);
    expect(result.problems[0]?.message).toContain("rules-listed");
  });

  it("REQ-003/S-1/AC-2 unknown and repeated items", () => {
    const items = [...SPECS_ITEMS.map((id) => item(id)), item("extra"), item("ac-verifiable")];
    const result = checkChecklistText(checklist(items));
    expect(brief(result.problems)).toEqual(["17 CHECKLIST_ITEM_UNKNOWN", "20 CHECKLIST_ITEM_DUPLICATE"]);
    expect(result.problems[0]?.message).toContain("extra");
    expect(result.problems[1]?.message).toContain("ac-verifiable");
  });

  it("REQ-003/S-1/AC-3 an item the agent marked missing", () => {
    const items = SPECS_ITEMS.map((id) => (id === "files-predicted" ? item(id, "missing", "reason: architecture not done") : item(id)));
    const result = checkChecklistText(checklist(items));
    expect(brief(result.problems)).toEqual(["14 ITEM_NOT_COVERED"]);
    expect(result.problems[0]?.message).toContain("files-predicted");
    expect(result.problems[0]?.message).toContain("architecture not done");
  });

  it("REQ-003/S-1/AC-4 covered item without anchor", () => {
    const items = SPECS_ITEMS.map((id) => item(id));
    items[0] = item("behaviour-described", "covered", "note: none");
    items[1] = item("ac-verifiable", "missing", "reason: ''");
    items[2] = item("rules-listed", "done");
    const result = checkChecklistText(checklist(items));
    expect(brief(result.problems)).toEqual(["5 ITEM_INVALID", "8 ITEM_INVALID", "11 ITEM_INVALID"]);
  });

  it("REQ-003/S-1/AC-4 a checklist that is not a mapping or whose items are not a list is invalid", () => {
    expect(brief(checkChecklistText("- a\n- b\n").problems)).toEqual(["1 CHECKLIST_INVALID"]);
    expect(brief(checkChecklistText("format: 1\nstage: specs\ntarget: REQ-003/S-2\nitems: none\n").problems)).toEqual([
      "4 CHECKLIST_INVALID",
    ]);
    expect(brief(checkChecklistText("format: 1\nstage: [unclosed\n").problems)).toEqual(["2 YAML_INVALID"]);
  });

  it("REQ-003/S-1/AC-5 unknown stage", () => {
    const result = checkChecklistText(checklist([item("anything")], "deploy"));
    expect(brief(result.problems)).toEqual(["2 STAGE_UNKNOWN"]);
    expect(result.problems[0]?.message).toContain("deploy");
  });

  it("REQ-003/S-1/AC-5 invalid target, format and keys", () => {
    const text = checklist(SPECS_ITEMS.map((id) => item(id)), "specs", "REQ-3/S-2")
      .replace("format: 1", "format: 2")
      .concat("\nowner: me");
    expect(brief(checkChecklistText(text).problems)).toEqual(["17 UNKNOWN_KEY", "1 FORMAT_UNSUPPORTED", "3 TARGET_INVALID"]);
  });
});
