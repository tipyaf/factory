import { describe, expect, it } from "vitest";
import { checkPlanAgainstBreakdown } from "../../../src/spec/architecture.ts";
import type { Problem } from "../../../src/spec/read.ts";

const BREAKDOWN = [
  "---",
  "format: 1",
  "request: REQ-010",
  "---",
  "## Stories",
  "### S-1 — Parse the plan",
  "Component: kernel",
  "Depends on: none",
  "Needs: N-1",
  "",
  "### S-2 — Check the plan",
  "Component: kernel",
  "Depends on: S-1",
  "Needs: N-2",
  "",
].join("\n");

const HEAD: readonly string[] = [
  "---", // 1
  "format: 1", // 2
  "request: REQ-010", // 3
  "---", // 4
  "## Modules", // 5
  "The kernel gains a plan parser.", // 6
  "", // 7
  "## Interfaces", // 8
  "- `parsePlan` — (text: string) => Plan", // 9
  "", // 10
  "## Data changes", // 11
  "None.", // 12
  "", // 13
  "## Stories", // 14
];

const STORIES_LINE = 14;

const S1: readonly string[] = [
  "### S-1 — Parse the plan",
  "Component: kernel",
  "Depends on: none",
  "Interfaces: parsePlan",
  "Predicted files:",
  "- packages/kernel/src/a.ts",
  "",
];

const S2: readonly string[] = [
  "### S-2 — Check the plan",
  "Component: kernel",
  "Depends on: S-1",
  "Interfaces: parsePlan",
  "Predicted files:",
  "- packages/kernel/src/b.ts",
  "",
];

const S3: readonly string[] = [
  "### S-3 — Report the plan",
  "Component: kernel",
  "Depends on: S-2",
  "Interfaces: parsePlan",
  "Predicted files:",
  "- packages/kernel/src/c.ts",
  "",
];

const TAIL: readonly string[] = ["## Decisions", "- D-1 — Parse with one pure function", "", "## Risks", "None."];

function plan(stories: readonly (readonly string[])[]): string {
  return [...HEAD, ...stories.flat(), ...TAIL].join("\n");
}

/** Replaces one whole line of a story block, which must hold it. */
function edited(block: readonly string[], from: string, to: string): string[] {
  if (!block.includes(from)) throw new Error(`no line ${from}`);
  return block.map((line) => (line === from ? to : line));
}

/** The file line of the first line of `text` equal to `line`. */
function lineOf(text: string, line: string): number {
  const index = text.split("\n").indexOf(line);
  if (index < 0) throw new Error(`no line ${line}`);
  return index + 1;
}

const MATCHING = plan([S1, S2]);

describe("REQ-031/S-6 the plan's stories are the breakdown's", () => {
  it("REQ-031/S-6/AC-1 a matching plan, in either file order, has no problem, and no breakdown is held to nothing", () => {
    expect(checkPlanAgainstBreakdown(MATCHING, BREAKDOWN)).toEqual([]);
    expect(checkPlanAgainstBreakdown(plan([S2, S1]), BREAKDOWN)).toEqual([]);
    expect(checkPlanAgainstBreakdown(MATCHING, undefined)).toEqual([]);
  });

  it("REQ-031/S-6/AC-1 a missing, an unlisted, a retitled, a moved or a rewired story is a problem on architecture.md at its line", () => {
    const retitled = plan([S1, edited(S2, "### S-2 — Check the plan", "### S-2 — Validate the plan")]);
    const moved = plan([edited(S1, "Component: kernel", "Component: web"), S2]);
    const rewired = plan([S1, edited(S2, "Depends on: S-1", "Depends on: none")]);
    const unlisted = plan([S1, S2, S3]);
    const cases: readonly [string, string, string, number][] = [
      ["no S-2", plan([S1]), "PLAN_BREAKDOWN_MISSING", STORIES_LINE],
      ["a third story", unlisted, "PLAN_BREAKDOWN_UNLISTED", lineOf(unlisted, "### S-3 — Report the plan")],
      ["another title", retitled, "PLAN_BREAKDOWN_TITLE", lineOf(retitled, "### S-2 — Validate the plan")],
      ["another component", moved, "PLAN_BREAKDOWN_COMPONENT", lineOf(moved, "### S-1 — Parse the plan")],
      ["other dependencies", rewired, "PLAN_BREAKDOWN_DEPENDS", lineOf(rewired, "### S-2 — Check the plan")],
    ];
    for (const [name, text, code, line] of cases) {
      const problems = checkPlanAgainstBreakdown(text, BREAKDOWN);
      expect(problems.map((problem: Problem) => `${problem.path ?? "?"}:${String(problem.line)} ${problem.code}`), name).toEqual([`architecture.md:${String(line)} ${code}`]);
    }
    expect(checkPlanAgainstBreakdown(plan([S1]), BREAKDOWN)[0]?.message).toBe("S-2 is in breakdown.md but is not planned");
    expect(checkPlanAgainstBreakdown(unlisted, BREAKDOWN)[0]?.message).toBe("S-3 is planned but is not in breakdown.md");
  });

  it("REQ-031/S-6/AC-1 titles are compared after trimming and collapsing blanks", () => {
    const spaced = plan([S1, edited(S2, "### S-2 — Check the plan", "### S-2 — Check   the  plan  ")]);
    expect(checkPlanAgainstBreakdown(spaced, BREAKDOWN)).toEqual([]);
  });
});
