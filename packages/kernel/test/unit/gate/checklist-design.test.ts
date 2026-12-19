import { describe, expect, it } from "vitest";
import { checkChecklistText } from "../../../src/gate/checklist.ts";
import { REQUIRED_ITEMS, requiredItems, SEMANTIC_ITEMS, semanticItems, STAGES, stagesOf } from "../../../src/gate/required-items.ts";
import type { Problem } from "../../../src/spec/read.ts";

const DOMAIN = ".factory/requests/REQ-010/dossier/domain.md";
const DESIGN_ITEMS = ["domain-complete", "questions-resolved", "decisions-recorded", "request-faithful", "rules-respected", "english"];

function item(id: string, state = "covered", extra = `anchor: ${DOMAIN}#actors`): string[] {
  return [`  - id: ${id}`, `    state: ${state}`, `    ${extra}`];
}

function checklist(items: readonly string[][], stage = "design", target = "REQ-010"): string {
  return ["format: 1", `stage: ${stage}`, `target: ${target}`, "items:", ...items.flat()].join("\n");
}

function brief(problems: readonly Problem[]): string[] {
  return problems.map((problem) => `${String(problem.line)} ${problem.code} ${problem.message}`);
}

describe("REQ-032/S-2 a checklist of the design stage", () => {
  it("REQ-032/S-2/AC-1 a request checklist for the design stage is accepted", () => {
    const result = checkChecklistText(checklist(DESIGN_ITEMS.map((id) => item(id))));
    expect(result.problems).toEqual([]);
    expect(result.checklist?.stage).toBe("design");
    expect(result.checklist?.target).toBe("REQ-010");
    expect(result.checklist?.items.map((entry) => [entry.id, entry.state, entry.anchor])).toEqual(DESIGN_ITEMS.map((id) => [id, "covered", `${DOMAIN}#actors`]));
  });

  it("REQ-032/S-2/AC-2 the stage requires its six items", () => {
    const items = [
      item("domain-complete"),
      item("questions-resolved"),
      item("decisions-recorded"),
      item("english"),
      item("red-gate-passed"),
      item("request-faithful"),
      item("rules-respected", "missing", "reason: no rules read"),
    ];
    const result = checkChecklistText(checklist(items));
    expect(brief(result.problems).sort()).toEqual(
      ["17 CHECKLIST_ITEM_UNKNOWN item `red-gate-passed` is not required by stage design", "23 ITEM_NOT_COVERED item `rules-respected` is not covered: no rules read"].sort(),
    );
    expect(result.problems.map((problem) => problem.code)).not.toContain("CHECKLIST_ITEM_MISSING");
  });

  it("REQ-032/S-2/AC-2 only a request has the stage, and it comes first", () => {
    const story = checkChecklistText(checklist(DESIGN_ITEMS.map((id) => item(id)), "design", "REQ-010/S-1"));
    expect(brief(story.problems)).toEqual(["3 TARGET_STAGE_MISMATCH stage design gates a request, not a story"]);
    const unknown = checkChecklistText(checklist([item("anything")], "deploy"));
    expect(brief(unknown.problems)).toEqual(['2 STAGE_UNKNOWN stage "deploy" has no gate; use design or breakdown or architecture or specs or build or acceptance']);
    expect(STAGES).toEqual(["design", "breakdown", "architecture", "specs", "build", "acceptance"]);
    expect(Object.keys(REQUIRED_ITEMS)).toEqual([...STAGES]);
    expect(Object.keys(SEMANTIC_ITEMS)).toEqual([...STAGES]);
    expect(stagesOf("REQ-010")).toEqual(["design", "breakdown", "architecture", "specs", "acceptance"]);
    expect(stagesOf("REQ-010/S-1")).toEqual(["specs", "build"]);
    expect(requiredItems("design", "request")).toEqual(DESIGN_ITEMS);
    expect(semanticItems("design", "request")).toEqual(["request-faithful", "rules-respected", "english"]);
  });
});
