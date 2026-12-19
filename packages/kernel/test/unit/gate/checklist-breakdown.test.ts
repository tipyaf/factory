import { describe, expect, it } from "vitest";
import { checkChecklistText } from "../../../src/gate/checklist.ts";
import { REQUIRED_ITEMS, requiredItems, SEMANTIC_ITEMS, semanticItems, STAGES, stagesOf } from "../../../src/gate/required-items.ts";
import type { Problem } from "../../../src/spec/read.ts";

const BREAKDOWN = ".factory/requests/REQ-010/breakdown.md";
const BREAKDOWN_ITEMS = ["needs-mapped", "graph-acyclic", "stories-sized", "mapping-faithful"];

function item(id: string, state = "covered", extra = `anchor: ${BREAKDOWN}#stories`): string[] {
  return [`  - id: ${id}`, `    state: ${state}`, `    ${extra}`];
}

function checklist(items: readonly string[][], stage = "breakdown", target = "REQ-010"): string {
  return ["format: 1", `stage: ${stage}`, `target: ${target}`, "items:", ...items.flat()].join("\n");
}

function brief(problems: readonly Problem[]): string[] {
  return problems.map((problem) => `${String(problem.line)} ${problem.code} ${problem.message}`);
}

describe("REQ-031/S-2 a checklist of the breakdown stage", () => {
  it("REQ-031/S-2/AC-1 a request checklist for the breakdown stage is accepted", () => {
    const result = checkChecklistText(checklist(BREAKDOWN_ITEMS.map((id) => item(id))));
    expect(result.problems).toEqual([]);
    expect(result.checklist?.stage).toBe("breakdown");
    expect(result.checklist?.target).toBe("REQ-010");
    expect(result.checklist?.items.map((entry) => [entry.id, entry.state, entry.anchor])).toEqual(
      BREAKDOWN_ITEMS.map((id) => [id, "covered", `${BREAKDOWN}#stories`]),
    );
  });

  it("REQ-031/S-2/AC-2 the stage requires its four items", () => {
    const items = [item("needs-mapped"), item("graph-acyclic"), item("red-gate-passed"), item("stories-sized", "missing", "reason: no sizes")];
    const result = checkChecklistText(checklist(items));
    expect(brief(result.problems).sort()).toEqual(
      [
        "4 CHECKLIST_ITEM_MISSING required item `mapping-faithful` is missing",
        "11 CHECKLIST_ITEM_UNKNOWN item `red-gate-passed` is not required by stage breakdown",
        "14 ITEM_NOT_COVERED item `stories-sized` is not covered: no sizes",
      ].sort(),
    );
  });

  it("REQ-031/S-2/AC-2 only a request has the stage, and the stage lists name it first", () => {
    const story = checkChecklistText(checklist(BREAKDOWN_ITEMS.map((id) => item(id)), "breakdown", "REQ-010/S-1"));
    expect(brief(story.problems)).toEqual(["3 TARGET_STAGE_MISMATCH stage breakdown gates a request, not a story"]);
    const unknown = checkChecklistText(checklist([item("anything")], "deploy"));
    expect(brief(unknown.problems)).toEqual(['2 STAGE_UNKNOWN stage "deploy" has no gate; use design or breakdown or architecture or specs or build or acceptance']);
    expect(STAGES).toEqual(["design", "breakdown", "architecture", "specs", "build", "acceptance"]);
    expect(Object.keys(REQUIRED_ITEMS)).toEqual(["design", "breakdown", "architecture", "specs", "build", "acceptance"]);
    expect(Object.keys(SEMANTIC_ITEMS)).toEqual(["design", "breakdown", "architecture", "specs", "build", "acceptance"]);
    expect(stagesOf("REQ-010")).toEqual(["design", "breakdown", "architecture", "specs", "acceptance"]);
    expect(stagesOf("REQ-010/S-1")).toEqual(["specs", "build"]);
    expect(requiredItems("breakdown", "request")).toEqual(BREAKDOWN_ITEMS);
    expect(semanticItems("breakdown", "request")).toEqual(["stories-sized", "mapping-faithful"]);
  });
});
