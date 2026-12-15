import { describe, expect, it } from "vitest";
import { checkChecklistText } from "../../../src/gate/checklist.ts";
import { REQUEST_REQUIRED_ITEMS, REQUIRED_ITEMS, requiredItems, SEMANTIC_ITEMS, semanticItems, stagesOf } from "../../../src/gate/required-items.ts";
import type { Problem } from "../../../src/spec/read.ts";

const ANCHOR = ".factory/requests/REQ-010/request.md#need";
const REQUEST_SPECS_ITEMS = ["need-described", "scope-covered", "stories-gated", "rules-listed"];
const ACCEPTANCE_ITEMS = ["stories-landed", "tests-green", "profile-checks-pass", "coverage-complete"];
const BUILD_ITEMS = ["red-gate-passed", "tests-intact", "commit-order", "story-tests-green", "profile-rules-pass", "no-forbidden-pattern", "sources-classified", "review-closed"];

function item(id: string, state = "covered", extra = `anchor: ${ANCHOR}`): string[] {
  return [`  - id: ${id}`, `    state: ${state}`, `    ${extra}`];
}

function checklist(items: readonly string[][], stage = "specs", target = "REQ-010"): string {
  return ["format: 1", `stage: ${stage}`, `target: ${target}`, "items:", ...items.flat()].join("\n");
}

function brief(problems: readonly Problem[]): string[] {
  return problems.map((problem: Problem) => `${problem.code} ${problem.message}`);
}

describe("REQ-028/S-1 the specs checklist of a request", () => {
  it("REQ-028/S-1/AC-1 the request's specs checklist is accepted", () => {
    const result = checkChecklistText(checklist(REQUEST_SPECS_ITEMS.map((id) => item(id))));
    expect(result.problems).toEqual([]);
    expect(result.checklist?.stage).toBe("specs");
    expect(result.checklist?.target).toBe("REQ-010");
    expect(result.checklist?.items.map((entry) => entry.id)).toEqual(REQUEST_SPECS_ITEMS);
  });

  it("REQ-028/S-1/AC-1 the request's items are required, not the story's", () => {
    const items = [item("behaviour-described"), item("scope-covered"), item("stories-gated", "missing", "reason: S-2 not gated")];
    const result = checkChecklistText(checklist(items));
    expect(result.checklist).toBeUndefined();
    expect(brief(result.problems).sort()).toEqual(
      [
        "CHECKLIST_ITEM_UNKNOWN item `behaviour-described` is not required by stage specs",
        "CHECKLIST_ITEM_MISSING required item `need-described` is missing",
        "CHECKLIST_ITEM_MISSING required item `rules-listed` is missing",
        "ITEM_NOT_COVERED item `stories-gated` is not covered: S-2 not gated",
      ].sort(),
    );
  });

  it("REQ-028/S-1/AC-2 specs gates a request, build and acceptance keep the mismatch", () => {
    const specs = checkChecklistText(checklist(REQUEST_SPECS_ITEMS.map((id) => item(id))));
    expect(specs.problems).toEqual([]);
    const build = checkChecklistText(checklist(BUILD_ITEMS.map((id) => item(id)), "build", "REQ-010"));
    expect(brief(build.problems)).toEqual(["TARGET_STAGE_MISMATCH stage build gates a story, not a request"]);
    const acceptance = checkChecklistText(checklist(ACCEPTANCE_ITEMS.map((id) => item(id)), "acceptance", "REQ-010/S-1"));
    expect(brief(acceptance.problems)).toEqual(["TARGET_STAGE_MISMATCH stage acceptance gates a request, not a story"]);
  });

  it("REQ-028/S-1/AC-2 the item lists follow the kind of the target", () => {
    expect(REQUEST_REQUIRED_ITEMS.specs).toEqual(REQUEST_SPECS_ITEMS);
    expect(requiredItems("specs", "request")).toEqual(REQUEST_REQUIRED_ITEMS.specs);
    expect(requiredItems("specs", "story")).toEqual(REQUIRED_ITEMS.specs);
    expect(requiredItems("build", "request")).toEqual(REQUIRED_ITEMS.build);
    expect(semanticItems("specs", "request")).toEqual(["need-described", "scope-covered"]);
    expect(semanticItems("specs", "story")).toEqual(SEMANTIC_ITEMS.specs);
    expect(stagesOf("REQ-010")).toEqual(["specs", "acceptance"]);
  });
});
