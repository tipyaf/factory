import { describe, expect, it } from "vitest";
import { checkChecklistText, STORY_TARGET, TARGET } from "../../../src/gate/checklist.ts";
import { REQUEST_TARGET, REQUIRED_ITEMS, SEMANTIC_ITEMS, STAGES } from "../../../src/gate/required-items.ts";
import type { Problem } from "../../../src/spec/read.ts";

const ANCHOR = ".factory/requests/REQ-010/request.md#stories";
const ACCEPTANCE_ITEMS = ["stories-landed", "tests-green", "profile-checks-pass", "coverage-complete"];
const SPECS_ITEMS = ["behaviour-described", "ac-verifiable", "rules-listed", "files-predicted"];
const BUILD_ITEMS = ["red-gate-passed", "tests-intact", "commit-order", "story-tests-green", "profile-rules-pass", "no-forbidden-pattern", "sources-classified", "review-closed"];

function item(id: string, state = "covered", extra = `anchor: ${ANCHOR}`): string[] {
  return [`  - id: ${id}`, `    state: ${state}`, `    ${extra}`];
}

function checklist(items: readonly string[][], stage = "acceptance", target = "REQ-010"): string {
  return ["format: 1", `stage: ${stage}`, `target: ${target}`, "items:", ...items.flat()].join("\n");
}

function brief(problems: readonly Problem[]): string[] {
  return problems.map((problem) => `${String(problem.line)} ${problem.code} ${problem.message}`);
}

describe("REQ-027/S-1 a checklist on a request target", () => {
  it("REQ-027/S-1/AC-1 a request checklist is accepted", () => {
    expect(STAGES).toEqual(["specs", "build", "acceptance"]);
    expect(REQUIRED_ITEMS.acceptance).toEqual(ACCEPTANCE_ITEMS);
    expect(SEMANTIC_ITEMS.acceptance).toEqual([]);
    const result = checkChecklistText(checklist(ACCEPTANCE_ITEMS.map((id) => item(id))));
    expect(result.problems).toEqual([]);
    expect(result.checklist?.stage).toBe("acceptance");
    expect(result.checklist?.target).toBe("REQ-010");
    expect(result.checklist?.items.map((entry) => [entry.id, entry.state, entry.anchor])).toEqual(
      ACCEPTANCE_ITEMS.map((id) => [id, "covered", ANCHOR]),
    );
  });

  it("REQ-027/S-1/AC-1 the request and story target forms", () => {
    expect(REQUEST_TARGET.test("REQ-010")).toBe(true);
    expect(REQUEST_TARGET.test("REQ-1234")).toBe(true);
    for (const text of ["REQ-10", "REQ-010/S-1", "xREQ-010", "REQ-010x"]) expect(REQUEST_TARGET.test(text), text).toBe(false);
    expect(STORY_TARGET.test("REQ-010/S-1")).toBe(true);
    expect(STORY_TARGET.test("REQ-010")).toBe(false);
    expect(TARGET).toBe(STORY_TARGET);
  });

  it("REQ-027/S-1/AC-2 the stage requires its four items", () => {
    const items = [
      item("stories-landed"),
      item("profile-checks-pass"),
      item("red-gate-passed"),
      item("coverage-complete", "missing", "reason: coverage fails"),
    ];
    const result = checkChecklistText(checklist(items));
    expect(brief(result.problems).sort()).toEqual(
      [
        "4 CHECKLIST_ITEM_MISSING required item `tests-green` is missing",
        "11 CHECKLIST_ITEM_UNKNOWN item `red-gate-passed` is not required by stage acceptance",
        "14 ITEM_NOT_COVERED item `coverage-complete` is not covered: coverage fails",
      ].sort(),
    );
  });

  it("REQ-027/S-1/AC-3 the kind of the target must fit the stage", () => {
    const cases: [string, readonly string[], string, string][] = [
      ["acceptance", ACCEPTANCE_ITEMS, "REQ-010/S-1", "stage acceptance gates a request, not a story"],
      ["specs", SPECS_ITEMS, "REQ-010", "stage specs gates a story, not a request"],
      ["build", BUILD_ITEMS, "REQ-010", "stage build gates a story, not a request"],
    ];
    for (const [stage, ids, target, message] of cases) {
      const result = checkChecklistText(checklist(ids.map((id) => item(id)), stage, target));
      expect(brief(result.problems), stage).toEqual([`3 TARGET_STAGE_MISMATCH ${message}`]);
    }
  });

  it("REQ-027/S-1/AC-3 a target of neither form is invalid", () => {
    const invalid = "3 TARGET_INVALID `target` must be a request ID such as `REQ-002` or a full story ID such as `REQ-002/S-1`";
    const request = checkChecklistText(checklist(ACCEPTANCE_ITEMS.map((id) => item(id)), "acceptance", "REQ-10"));
    expect(brief(request.problems)).toEqual([invalid]);
    const story = checkChecklistText(checklist(SPECS_ITEMS.map((id) => item(id)), "specs", "REQ-010/S-0"));
    expect(brief(story.problems)).toEqual([invalid]);
  });
});
