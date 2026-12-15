import { describe, expect, it } from "vitest";
import type { Problem } from "../../../src/spec/read.ts";
import { checkRequestSpecs, type StoryText } from "../../../src/spec/references.ts";

const PLAN_CODES = new Set(["PLAN_STORY_MISSING", "PLAN_STORY_UNPLANNED", "PLAN_COMPONENT_MISMATCH", "PLAN_DEPENDS_MISMATCH", "PLAN_FILES_OUTSIDE"]);

const S2_HEADING = "### S-2 — Square";

const PLAN_LINES: readonly string[] = [
  "---",
  "format: 1",
  "request: REQ-010",
  "---",
  "## Modules",
  "The kernel gains a math module.",
  "",
  "## Interfaces",
  "None.",
  "",
  "## Data changes",
  "None.",
  "",
  "## Stories",
  "### S-1 — Double and half",
  "Component: kernel",
  "Depends on: none",
  "Interfaces: none",
  "Predicted files:",
  "- packages/kernel/src/a.ts",
  "- packages/kernel/src/b.ts",
  "",
  S2_HEADING,
  "Component: kernel",
  "Depends on: S-1",
  "Interfaces: none",
  "Predicted files:",
  "- packages/kernel/src/c.ts",
  "",
  "## Decisions",
  "- D-1 — One pure function per operation (cites: CODE-004)",
  "",
  "## Risks",
  "None.",
];

const PLAN = PLAN_LINES.join("\n");

interface StoryOptions {
  readonly component?: string;
  readonly dependsOn?: readonly string[];
  readonly files?: readonly string[];
}

function story(id: string, options: StoryOptions = {}): StoryText {
  const lines = [
    "---",
    "format: 1",
    `id: ${id}`,
    "request: REQ-010",
    `title: Story ${id}`,
    `component: ${options.component ?? "kernel"}`,
    `depends_on: [${(options.dependsOn ?? []).join(", ")}]`,
    "rules: [CODE-004]",
    "predicted_files:",
    ...(options.files ?? []).map((file) => `  - ${file}`),
    "---",
    "## Behaviour",
    "Does it.",
    "",
    "## Acceptance criteria",
    "### AC-1 — Works",
    "Given a",
    "When b",
    "Then c",
    "Level: unit",
  ];
  return { fileName: `${id}.md`, text: lines.join("\n") };
}

function request(stories: readonly StoryText[]): string {
  return [
    "---",
    "format: 1",
    "id: REQ-010",
    "type: feature",
    "title: Demo",
    "wave: W0",
    "components: [kernel]",
    "---",
    "## Need",
    "Why.",
    "## Scope",
    "- What.",
    "## Stories",
    ...stories.map((item) => {
      const id = item.fileName.replace(".md", "");
      return `- ${id} — Story ${id}`;
    }),
  ].join("\n");
}

const S1 = story("S-1", { files: ["packages/kernel/src/a.ts", "packages/kernel/src/b.ts"] });
const S2 = story("S-2", { dependsOn: ["S-1"], files: ["packages/kernel/src/c.ts"] });

// An explicit undefined means a request with no plan; only an omitted argument uses PLAN.
function check(stories: readonly StoryText[], ...plan: [] | [string | undefined]): readonly Problem[] {
  const planText = plan.length === 0 ? PLAN : plan[0];
  return checkRequestSpecs({
    folder: "REQ-010",
    requestText: request(stories),
    stories,
    ruleIds: new Set(["CODE-004"]),
    componentIds: new Set(["kernel", "web"]),
    ...(planText === undefined ? {} : { planText }),
  });
}

function planProblems(problems: readonly Problem[]): readonly Problem[] {
  return problems.filter((item) => PLAN_CODES.has(item.code));
}

describe("REQ-030/S-7 the stories are checked against the plan", () => {
  it("REQ-030/S-7/AC-1 matching stories give no problem and each difference from the plan is reported on the file at fault", () => {
    expect(check([S1, S2])).toEqual([]);
    expect(check([story("S-1", { files: ["packages/kernel/src/a.ts"] }), S2])).toEqual([]);
    const cases: readonly [string, readonly StoryText[], string | undefined, readonly string[]][] = [
      ["no story S-2 file", [S1], PLAN, ["PLAN_STORY_MISSING architecture.md"]],
      ["a story file S-3", [S1, S2, story("S-3")], PLAN, ["PLAN_STORY_UNPLANNED stories/S-3.md"]],
      ["S-1 of component web", [story("S-1", { component: "web", files: ["packages/kernel/src/a.ts"] }), S2], PLAN, ["PLAN_COMPONENT_MISMATCH stories/S-1.md"]],
      ["S-2 with depends_on []", [S1, story("S-2", { files: ["packages/kernel/src/c.ts"] })], PLAN, ["PLAN_DEPENDS_MISMATCH stories/S-2.md"]],
      ["S-1 predicting z.ts", [story("S-1", { files: ["packages/kernel/src/a.ts", "packages/kernel/src/z.ts"] }), S2], PLAN, ["PLAN_FILES_OUTSIDE stories/S-1.md"]],
      ["no story file at all", [], PLAN, []],
      ["no planText", [S1, story("S-3", { component: "web" })], undefined, []],
    ];
    for (const [name, stories, planText, expected] of cases) {
      const problems = planProblems(check(stories, planText));
      expect(
        problems.map((item) => `${item.code} ${item.path ?? "?"}`),
        name,
      ).toEqual(expected);
    }
    const missing = planProblems(check([S1]))[0];
    expect(missing?.message).toBe("S-2 is planned but has no story file");
    expect(missing?.line).toBe(PLAN_LINES.indexOf(S2_HEADING) + 1);
    expect(planProblems(check([S1, S2, story("S-3")]))[0]?.message).toBe("S-3 is not in architecture.md");
    const outside = planProblems(check([story("S-1", { files: ["packages/kernel/src/a.ts", "packages/kernel/src/z.ts"] }), S2]))[0];
    expect(outside?.message).toContain("packages/kernel/src/z.ts");
  });

  it("REQ-030/S-7/AC-1 a depends_on that repeats an entry of the plan's set is the same set and gives no problem", () => {
    const repeated = story("S-2", { dependsOn: ["S-1", "S-1"], files: ["packages/kernel/src/c.ts"] });
    expect(planProblems(check([S1, repeated]))).toEqual([]);
    const missing = story("S-2", { dependsOn: ["S-3", "S-3"], files: ["packages/kernel/src/c.ts"] });
    expect(planProblems(check([S1, missing])).map((item) => `${item.code} ${item.path ?? "?"}`)).toEqual(["PLAN_DEPENDS_MISMATCH stories/S-2.md"]);
  });
});
