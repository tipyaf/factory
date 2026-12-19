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
  return problems.map((problem) => `${String(problem.line)} ${problem.code} ${problem.message}`);
}

describe("REQ-003/S-1 read a checklist against the required items", () => {
  it("REQ-003/S-1/AC-1 a complete checklist has no problems", () => {
    const result = checkChecklistText(checklist(SPECS_ITEMS.map((id) => item(id))) + "\r\n\r\n");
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
      design: ["domain-complete", "questions-resolved", "decisions-recorded", "request-faithful", "rules-respected", "english"],
      breakdown: ["needs-mapped", "graph-acyclic", "stories-sized", "mapping-faithful"],
      architecture: ["stories-mapped", "interfaces-defined", "files-predicted", "choices-cited"],
      specs: ["behaviour-described", "ac-verifiable", "rules-listed", "files-predicted"],
      build: ["red-gate-passed", "tests-intact", "commit-order", "story-tests-green", "profile-rules-pass", "no-forbidden-pattern", "sources-classified", "review-closed"],
      acceptance: ["stories-landed", "tests-green", "profile-checks-pass", "coverage-complete"],
    });
    const build = checkChecklistText(checklist(REQUIRED_ITEMS.build.map((id) => item(id)), "build", "REQ-1234/S-10"));
    expect(build.problems).toEqual([]);
    expect(build.checklist?.target).toBe("REQ-1234/S-10");
  });

  it("REQ-008/S-6/AC-1 the build items replace the type check and lint with the profile checks", () => {
    expect(REQUIRED_ITEMS.build).toEqual([
      "red-gate-passed",
      "tests-intact",
      "commit-order",
      "story-tests-green",
      "profile-rules-pass",
      "no-forbidden-pattern",
      "sources-classified",
      "review-closed",
    ]);
    const old = checkChecklistText(checklist([...REQUIRED_ITEMS.build, "typecheck-lint-clean"].map((id) => item(id)), "build", "REQ-010/S-1"));
    expect(old.problems.map((problem) => problem.code)).toEqual(["CHECKLIST_ITEM_UNKNOWN"]);
  });

  it("REQ-003/S-1/AC-2 a missing required item", () => {
    const result = checkChecklistText(checklist(SPECS_ITEMS.filter((id) => id !== "rules-listed").map((id) => item(id))));
    expect(brief(result.problems)).toEqual(["4 CHECKLIST_ITEM_MISSING required item `rules-listed` is missing"]);
  });

  it("REQ-003/S-1/AC-2 unknown and repeated items", () => {
    const items = [...SPECS_ITEMS.map((id) => item(id)), item("extra"), item("ac-verifiable")];
    expect(brief(checkChecklistText(checklist(items)).problems)).toEqual([
      "17 CHECKLIST_ITEM_UNKNOWN item `extra` is not required by stage specs",
      "20 CHECKLIST_ITEM_DUPLICATE item `ac-verifiable` is listed twice",
    ]);
  });

  it("REQ-003/S-1/AC-3 an item the agent marked missing", () => {
    const items = SPECS_ITEMS.map((id) => (id === "files-predicted" ? item(id, "missing", "reason: architecture not done") : item(id)));
    const result = checkChecklistText(checklist(items));
    expect(brief(result.problems)).toEqual(["14 ITEM_NOT_COVERED item `files-predicted` is not covered: architecture not done"]);
    expect(result.checklist?.items[3]).toEqual({ id: "files-predicted", state: "missing", reason: "architecture not done", line: 14 });
  });

  it("REQ-003/S-1/AC-4 covered item without anchor", () => {
    const items = SPECS_ITEMS.map((id) => item(id));
    items[0] = item("behaviour-described", "covered", "note: none");
    items[1] = item("ac-verifiable", "missing", "reason: ''");
    items[2] = item("rules-listed", "done");
    items[3] = ["  - id: files-predicted", "    state: covered"];
    const extra = [["  - [a]"], ["  - state: covered"], ["  - null"], ["  - id: ''"]];
    expect(brief(checkChecklistText(checklist([...items, ...extra])).problems)).toEqual([
      "5 ITEM_INVALID unknown item key `note`",
      "8 ITEM_INVALID item `ac-verifiable` is missing but has no `reason`",
      '11 ITEM_INVALID item `rules-listed` has state "done"; use covered or missing',
      "14 ITEM_INVALID item `files-predicted` is covered but has no `anchor`",
      "16 ITEM_INVALID an item must be a mapping",
      "17 ITEM_INVALID an item needs an `id`",
      "18 ITEM_INVALID an item must be a mapping",
      "19 ITEM_INVALID an item needs an `id`",
    ]);
  });

  it("REQ-003/S-1/AC-4 a checklist that is not a mapping or whose items are not a list is invalid", () => {
    const notMap = checkChecklistText("- a\n- b\n");
    expect(brief(notMap.problems)).toEqual(["1 CHECKLIST_INVALID a checklist must be a mapping of keys to values"]);
    expect(notMap.checklist).toBeUndefined();
    const notList = checkChecklistText("format: 1\nstage: specs\ntarget: REQ-003/S-2\nitems: none\n");
    expect(brief(notList.problems)).toEqual(["4 CHECKLIST_INVALID `items` must be a list"]);
    expect(notList.checklist).toBeUndefined();
    const yaml = checkChecklistText("format: 1\nstage: [unclosed\n").problems;
    expect(yaml.map((problem) => [problem.line, problem.code])).toEqual([[2, "YAML_INVALID"]]);
    expect(yaml[0]?.message).not.toContain("\n");
    expect(yaml[0]?.message.length).toBeGreaterThan(20);
  });

  it("REQ-003/S-1/AC-5 unknown stage", () => {
    const result = checkChecklistText(checklist([item("anything")], "deploy"));
    expect(brief(result.problems)).toEqual(['2 STAGE_UNKNOWN stage "deploy" has no gate; use design or breakdown or architecture or specs or build or acceptance']);
    expect(result.checklist).toBeUndefined();
  });

  it("REQ-003/S-1/AC-5 invalid target, format and keys", () => {
    const text = checklist(SPECS_ITEMS.map((id) => item(id)), "specs", "REQ-3/S-2")
      .replace("format: 1", "format: 2")
      .concat("\nowner: me");
    expect(brief(checkChecklistText(text).problems)).toEqual([
      "17 UNKNOWN_KEY unknown key `owner`",
      "1 FORMAT_UNSUPPORTED format 2 is not supported; use 1",
      "3 TARGET_INVALID `target` must be a request ID such as `REQ-002` or a full story ID such as `REQ-002/S-1`",
    ]);
    for (const target of ["xREQ-003/S-2", "REQ-003/S-2x", "REQ-003/S-0", "REQ-003/S-", "7"]) {
      const result = checkChecklistText(checklist(SPECS_ITEMS.map((id) => item(id)), "specs", target));
      expect(result.problems.map((problem) => problem.code), target).toEqual(["TARGET_INVALID"]);
    }
    expect(checkChecklistText(checklist(SPECS_ITEMS.map((id) => item(id)), "specs", "7")).checklist).toBeUndefined();
    expect(brief(checkChecklistText("format: 1\n").problems)).toEqual([
      "1 KEY_MISSING missing key `stage`",
      "1 KEY_MISSING missing key `target`",
      "1 KEY_MISSING missing key `items`",
    ]);
  });
});
