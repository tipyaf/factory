import { describe, expect, it } from "vitest";
import { checkArchitecture, readPlan } from "../../../src/spec/architecture.ts";
import { readDecisionsPath } from "../../../src/spec/project.ts";

// One line per entry: the comment gives the 1-based line number the cases below rely on.
const PLAN: readonly string[] = [
  "---", // 1
  "format: 1", // 2
  "request: REQ-010", // 3
  "---", // 4
  "## Modules", // 5
  "The kernel gains a plan parser.", // 6
  "", // 7
  "## Interfaces", // 8
  "- `parsePlan` — (text: string) => Plan", // 9
  "- `Plan` — { stories, decisions }", // 10
  "", // 11
  "## Data changes", // 12
  "None.", // 13
  "", // 14
  "## Stories", // 15
  "### S-1 — Parse the plan", // 16
  "Component: kernel", // 17
  "Depends on: none", // 18
  "Interfaces: parsePlan", // 19
  "Predicted files:", // 20
  "- packages/kernel/src/a.ts", // 21
  "", // 22
  "### S-2 — Check the plan", // 23
  "Component: kernel", // 24
  "Depends on: S-1", // 25
  "Interfaces: parsePlan, Plan", // 26
  "Predicted files:", // 27
  "- packages/kernel/src/b.ts", // 28
  "- packages/kernel/test/b.test.ts", // 29
  "", // 30
  "## Decisions", // 31
  "- D-1 — Parse with one pure function (cites: CODE-004, P-1)", // 32
  "- D-2 — Keep the order of the stories (cites: ADR-0007)", // 33
  "- D-3 — Keep the proposals in the request (cites: P-2)", // 34
  "", // 35
  "## Risks", // 36
  "None.", // 37
];

type Edits = Readonly<Record<number, readonly string[]>>;

/** The plan with each edited line replaced by its lines (none removes it). */
function plan(edits: Edits = {}): string {
  return PLAN.flatMap((line, index) => edits[index + 1] ?? [line]).join("\n");
}

function removed(from: number, to: number): Edits {
  const edits: Record<number, readonly string[]> = {};
  for (let line = from; line <= to; line += 1) edits[line] = [];
  return edits;
}

function proposalLines(id: string): string[] {
  return [
    "---", // 1
    "format: 1", // 2
    `id: ${id}`, // 3
    `title: Proposal ${id}`, // 4
    "---", // 5
    "## Context", // 6
    "The plan needs a reader.", // 7
    "", // 8
    "## Decision", // 9
    "One pure function reads it.", // 10
    "", // 11
    "## Consequences", // 12
    "The checker and the reader share one parse.", // 13
  ];
}

function proposal(id: string, fileName = `${id}.md`): { fileName: string; text: string } {
  return { fileName, text: proposalLines(id).join("\n") };
}

const PROPOSALS = [proposal("P-1"), proposal("P-2")];

interface Input {
  readonly planText: string | undefined;
  readonly proposals: readonly { fileName: string; text: string }[];
}

function check(input: Input): readonly { code: string; message: string; line: number; path?: string }[] {
  return checkArchitecture({
    folder: "REQ-010",
    planText: input.planText,
    proposals: input.proposals,
    ruleIds: new Set(["CODE-004"]),
    componentPaths: new Map([["kernel", "packages/kernel"]]),
    adrIds: new Set(["ADR-0007"]),
  });
}

interface Case {
  readonly name: string;
  readonly planText: string;
  readonly proposals: readonly { fileName: string; text: string }[];
  readonly code: string;
  readonly path: string;
  /** The line of the part at fault, when the part is one line of the text. */
  readonly line: number | undefined;
  /** A text the message must hold. */
  readonly naming: string | undefined;
}

function planCase(name: string, edits: Edits, code: string, line?: number, naming?: string): Case {
  return { name, planText: plan(edits), proposals: PROPOSALS, code, path: "architecture.md", line, naming };
}

function proposalCase(name: string, planText: string, proposals: Case["proposals"], code: string, path: string, line?: number): Case {
  return { name, planText, proposals, code, path, line, naming: undefined };
}

/** The cases whose expected problem is not among the problems, with what was found instead. */
function misses(cases: readonly Case[]): string[] {
  const result: string[] = [];
  for (const entry of cases) {
    const problems = check({ planText: entry.planText, proposals: entry.proposals });
    const found = problems.some(
      (problem) =>
        problem.code === entry.code &&
        problem.path === entry.path &&
        (entry.line === undefined || problem.line === entry.line) &&
        (entry.naming === undefined || problem.message.includes(entry.naming)),
    );
    if (!found) {
      const got = problems.map((problem) => `${problem.path ?? "?"}:${String(problem.line)} ${problem.code}`).join(", ");
      result.push(`${entry.name}: expected ${entry.path}:${String(entry.line ?? "?")} ${entry.code}, got [${got}]`);
    }
  }
  return result;
}

function storyLines(n: number): string[] {
  return [`### S-${String(n)} — Story ${String(n)}`, "Component: kernel", "Depends on: none", "Interfaces: none", "Predicted files:", `- packages/kernel/src/s${String(n)}.ts`, ""];
}

describe("REQ-030/S-1 the technical plan and the ADR proposals", () => {
  it("REQ-030/S-1/AC-1 a valid plan with two proposals has no problem, and a plan is required only by proposals", () => {
    expect(check({ planText: plan(), proposals: PROPOSALS })).toEqual([]);
    expect(check({ planText: undefined, proposals: [] })).toEqual([]);
    const missing = check({ planText: undefined, proposals: [proposal("P-1")] });
    expect(missing.map((problem) => `${problem.path ?? "?"} ${problem.code}`)).toEqual(["architecture.md PLAN_MISSING"]);
  });

  it("REQ-030/S-1/AC-1 readPlan returns the planned stories, the decisions and the interfaces", () => {
    const read = readPlan(plan());
    expect(read.stories).toMatchObject([
      {
        id: "S-1",
        title: "Parse the plan",
        component: "kernel",
        dependsOn: [],
        interfaces: ["parsePlan"],
        files: ["packages/kernel/src/a.ts"],
        line: 16,
      },
      {
        id: "S-2",
        title: "Check the plan",
        component: "kernel",
        dependsOn: ["S-1"],
        interfaces: ["parsePlan", "Plan"],
        files: ["packages/kernel/src/b.ts", "packages/kernel/test/b.test.ts"],
        line: 23,
      },
    ]);
    expect(read.decisions).toMatchObject([
      { id: "D-1", cites: ["CODE-004", "P-1"], line: 32 },
      { id: "D-2", cites: ["ADR-0007"], line: 33 },
      { id: "D-3", cites: ["P-2"], line: 34 },
    ]);
    expect(read.interfaces).toEqual(["parsePlan", "Plan"]);
  });

  it("REQ-030/S-1/AC-1 readPlan reads the body when the front matter is not valid YAML", () => {
    const read = readPlan(plan({ 3: ["request: [REQ-010"] }));
    expect(read.stories.map((story) => `${story.id} ${String(story.line)}`)).toEqual(["S-1 16", "S-2 23"]);
    expect(read.decisions.map((decision) => decision.id)).toEqual(["D-1", "D-2", "D-3"]);
    expect(read.interfaces).toEqual(["parsePlan", "Plan"]);
  });

  it("REQ-030/S-1/AC-2 the shape of the plan: front matter, sections and planned stories", () => {
    const nine = Array.from({ length: 9 }, (_, index) => storyLines(index + 1)).flat();
    const cases: Case[] = [
      planCase("request REQ-011", { 3: ["request: REQ-011"] }, "REQUEST_MISMATCH", 3),
      planCase("a status key", { 3: ["request: REQ-010", "status: draft"] }, "UNKNOWN_KEY", 4),
      planCase("no Risks", removed(35, 37), "SECTION_MISSING"),
      planCase("Risks before Decisions", { 30: ["", "## Risks", "None.", ""], 35: [], 36: [], 37: [] }, "SECTION_ORDER"),
      planCase("an empty Modules", { 6: [] }, "SECTION_EMPTY", 5),
      planCase("a heading Story one", { 23: ["### Story one"] }, "PLAN_STORY_HEADING", 23),
      planCase("stories S-1 and S-3", { 23: ["### S-3 — Check the plan"] }, "PLAN_STORY_NUMBERING", 23),
      planCase("no planned story", { ...removed(16, 29), 16: ["No story is planned."] }, "PLAN_STORY_COUNT"),
      planCase("nine planned stories", { ...removed(16, 29), 16: nine }, "PLAN_STORY_COUNT"),
    ];
    expect(misses(cases)).toEqual([]);
    expect(check({ planText: plan(), proposals: PROPOSALS })).toEqual([]);
  });

  it("REQ-030/S-1/AC-3 the fields of a planned story", () => {
    const eight = Array.from({ length: 8 }, (_, index) => `- packages/kernel/src/f${String(index + 1)}.ts`);
    const cases: Case[] = [
      planCase("no Component line", { 17: [] }, "PLAN_STORY_FIELD", undefined, "Component"),
      planCase("Component: web", { 17: ["Component: web"] }, "COMPONENT_UNKNOWN", 17),
      planCase("Depends on: S-9", { 25: ["Depends on: S-9"] }, "DEPENDENCY_UNKNOWN", 25),
      planCase("S-1 and S-2 depend on each other", { 18: ["Depends on: S-2"] }, "DEPENDENCY_CYCLE"),
      planCase("S-1 depends on itself", { 18: ["Depends on: S-1"] }, "DEPENDENCY_CYCLE"),
      planCase("Interfaces: parse", { 19: ["Interfaces: parse"] }, "INTERFACE_UNKNOWN", 19),
      planCase("no predicted file", { 21: [] }, "PLAN_FILES_COUNT"),
      planCase("eight predicted files", { 28: eight, 29: [] }, "PLAN_FILES_COUNT"),
      planCase("an absolute path", { 21: ["- /etc/hosts"] }, "PLAN_FILE_PATH", 21),
      planCase("a path out of the repository", { 21: ["- ../x.ts"] }, "PLAN_FILE_PATH", 21),
      planCase("a path starting with ./", { 21: ["- ./a.ts"] }, "PLAN_FILE_PATH", 21),
      planCase("a path of another component", { 21: ["- packages/other/x.ts"] }, "PLAN_FILE_OUTSIDE_COMPONENT", 21),
    ];
    expect(misses(cases)).toEqual([]);
    expect(check({ planText: plan({ 25: ["Depends on: none"] }), proposals: PROPOSALS })).toEqual([]);
    expect(check({ planText: plan({ 19: ["Interfaces: none"] }), proposals: PROPOSALS })).toEqual([]);
  });

  it("REQ-030/S-1/AC-4 every choice cites something that exists, and a proposal is a proposal", () => {
    const withStatus = proposalLines("P-1");
    withStatus.splice(4, 0, "status: accepted");
    const noConsequences = proposalLines("P-1").slice(0, 10);
    const cases: Case[] = [
      planCase("D-2 with no cites", { 33: ["- D-2 — Keep the order of the stories"] }, "DECISION_UNCITED", 33),
      planCase("D-2 citing CODE-999", { 33: ["- D-2 — Keep the order of the stories (cites: CODE-999)"] }, "RULE_UNKNOWN", 33),
      planCase("D-2 citing ADR-9999", { 33: ["- D-2 — Keep the order of the stories (cites: ADR-9999)"] }, "ADR_UNKNOWN", 33),
      planCase("D-2 citing P-3", { 33: ["- D-2 — Keep the order of the stories (cites: P-3)"] }, "PROPOSAL_UNKNOWN", 33),
      planCase("decisions D-1 and D-3", { 33: [] }, "PLAN_DECISION_NUMBERING", 33),
      planCase("an interface with no backticked name", { 10: ["- Plan — { stories, decisions }"] }, "PLAN_INTERFACE_ITEM", 10),
      planCase("two interfaces of one name", { 10: ["- `parsePlan` — (text: string, strict: boolean) => Plan"] }, "PLAN_INTERFACE_DUPLICATE", 10),
      proposalCase("a proposal named proposal.md", plan(), [...PROPOSALS, proposal("P-1", "proposal.md")], "PROPOSAL_NAME", "adr/proposal.md"),
      proposalCase("proposals P-1 and P-3", plan(), [proposal("P-1"), proposal("P-3")], "PROPOSAL_NUMBERING", "adr/P-3.md"),
      proposalCase("id P-2 in P-1.md", plan(), [proposal("P-2", "P-1.md"), proposal("P-2")], "PROPOSAL_ID_MISMATCH", "adr/P-1.md", 3),
      proposalCase("a status key", plan(), [{ fileName: "P-1.md", text: withStatus.join("\n") }, proposal("P-2")], "UNKNOWN_KEY", "adr/P-1.md", 5),
      proposalCase("no Consequences", plan(), [{ fileName: "P-1.md", text: noConsequences.join("\n") }, proposal("P-2")], "SECTION_MISSING", "adr/P-1.md"),
      proposalCase("P-2 cited by no decision", plan({ 34: ["- D-3 — Keep the proposals in the request (cites: CODE-004)"] }), PROPOSALS, "PROPOSAL_UNUSED", "adr/P-2.md"),
    ];
    expect(misses(cases)).toEqual([]);
  });

  it("REQ-030/S-1/AC-4 readDecisionsPath reads paths.decisions, else docs/decisions", () => {
    expect(readDecisionsPath("paths:\n  decisions: adr-folder")).toBe("adr-folder");
    expect(readDecisionsPath("components: {}")).toBe("docs/decisions");
    expect(readDecisionsPath("")).toBe("docs/decisions");
    expect(readDecisionsPath("paths: [unclosed\n  : {")).toBe("docs/decisions");
  });
});
