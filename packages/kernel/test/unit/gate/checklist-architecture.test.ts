import { describe, expect, it } from "vitest";
import { checkChecklistText } from "../../../src/gate/checklist.ts";
import { REQUIRED_ITEMS, requiredItems, SEMANTIC_ITEMS, semanticItems, STAGES, stagesOf } from "../../../src/gate/required-items.ts";
import type { Problem } from "../../../src/spec/read.ts";

const PLAN = ".factory/requests/REQ-010/architecture.md";
const ARCHITECTURE_ITEMS = ["stories-mapped", "interfaces-defined", "files-predicted", "choices-cited"];

function item(id: string, state = "covered", extra = `anchor: ${PLAN}#stories`): string[] {
  return [`  - id: ${id}`, `    state: ${state}`, `    ${extra}`];
}

function checklist(items: readonly string[][], stage = "architecture", target = "REQ-010"): string {
  return ["format: 1", `stage: ${stage}`, `target: ${target}`, "items:", ...items.flat()].join("\n");
}

function brief(problems: readonly Problem[]): string[] {
  return problems.map((problem) => `${String(problem.line)} ${problem.code} ${problem.message}`);
}

describe("REQ-030/S-2 a checklist of the architecture stage", () => {
  it("REQ-030/S-2/AC-1 a request checklist for the architecture stage is accepted", () => {
    const result = checkChecklistText(checklist(ARCHITECTURE_ITEMS.map((id) => item(id))));
    expect(result.problems).toEqual([]);
    expect(result.checklist?.stage).toBe("architecture");
    expect(result.checklist?.target).toBe("REQ-010");
    expect(result.checklist?.items.map((entry) => [entry.id, entry.state, entry.anchor])).toEqual(
      ARCHITECTURE_ITEMS.map((id) => [id, "covered", `${PLAN}#stories`]),
    );
  });

  it("REQ-030/S-2/AC-2 the stage requires its four items", () => {
    const items = [item("stories-mapped"), item("files-predicted"), item("red-gate-passed"), item("interfaces-defined", "missing", "reason: no shapes")];
    const result = checkChecklistText(checklist(items));
    expect(brief(result.problems).sort()).toEqual(
      [
        "4 CHECKLIST_ITEM_MISSING required item `choices-cited` is missing",
        "11 CHECKLIST_ITEM_UNKNOWN item `red-gate-passed` is not required by stage architecture",
        "14 ITEM_NOT_COVERED item `interfaces-defined` is not covered: no shapes",
      ].sort(),
    );
  });

  it("REQ-030/S-2/AC-2 only a request has the stage, and the stage lists name it first", () => {
    const story = checkChecklistText(checklist(ARCHITECTURE_ITEMS.map((id) => item(id)), "architecture", "REQ-010/S-1"));
    expect(brief(story.problems)).toEqual(["3 TARGET_STAGE_MISMATCH stage architecture gates a request, not a story"]);
    const unknown = checkChecklistText(checklist([item("anything")], "deploy"));
    expect(brief(unknown.problems)).toEqual(['2 STAGE_UNKNOWN stage "deploy" has no gate; use design or breakdown or architecture or specs or build or acceptance']);
    expect(STAGES).toEqual(["design", "breakdown", "architecture", "specs", "build", "acceptance"]);
    expect(Object.keys(REQUIRED_ITEMS)).toEqual(["design", "breakdown", "architecture", "specs", "build", "acceptance"]);
    expect(Object.keys(SEMANTIC_ITEMS)).toEqual(["design", "breakdown", "architecture", "specs", "build", "acceptance"]);
    expect(stagesOf("REQ-010")).toEqual(["design", "breakdown", "architecture", "specs", "acceptance"]);
    expect(stagesOf("REQ-010/S-1")).toEqual(["specs", "build"]);
    expect(requiredItems("architecture", "request")).toEqual(ARCHITECTURE_ITEMS);
    expect(semanticItems("architecture", "request")).toEqual(["stories-mapped", "interfaces-defined"]);
  });
});
