import { describe, expect, it } from "vitest";
import { readProjectComponents } from "../../../src/spec/project.ts";
import type { Problem } from "../../../src/spec/read.ts";
import { checkRequestSpecs, type StoryText } from "../../../src/spec/references.ts";
import { checkRuleSource } from "../../../src/spec/rules.ts";

interface StoryOptions {
  readonly dependsOn?: readonly string[];
  readonly rules?: readonly string[];
  readonly component?: string;
}

function story(id: string, options: StoryOptions = {}): StoryText {
  const lines = [
    "---",
    "format: 1",
    `id: ${id}`,
    "request: REQ-002",
    `title: Story ${id}`,
    `component: ${options.component ?? "kernel"}`,
    `depends_on: [${(options.dependsOn ?? []).join(", ")}]`,
    `rules: [${(options.rules ?? []).join(", ")}]`,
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

function request(storyIds: readonly string[], rules: readonly string[] = [], components: readonly string[] = ["kernel"]): string {
  return [
    "---",
    "format: 1",
    "id: REQ-002",
    "type: feature",
    "title: Demo",
    "wave: W0",
    `components: [${components.join(", ")}]`,
    `rules: [${rules.join(", ")}]`,
    "---",
    "## Need",
    "Why.",
    "## Scope",
    "- What.",
    "## Stories",
    ...storyIds.map((id) => `- ${id} — Story ${id}`),
  ].join("\n");
}

function check(stories: readonly StoryText[], requestRules: readonly string[] = [], components?: readonly string[]): readonly Problem[] {
  return checkRequestSpecs({
    folder: "REQ-002",
    requestText: request(
      stories.map((item) => item.fileName.replace(".md", "")),
      requestRules,
      components,
    ),
    stories,
    ruleIds: new Set(["TST-001", "CODE-002"]),
    componentIds: new Set(["kernel"]),
  });
}

function brief(problems: readonly Problem[]): string[] {
  return problems.map((problem) => `${problem.path ?? "?"}:${String(problem.line)} ${problem.code} ${problem.message}`);
}

function checkRule(lines: readonly string[], fileName = "TST-001.md"): ReturnType<typeof checkRuleSource> {
  return checkRuleSource({ fileName, text: lines.join("\n") });
}

const RULE = ["---", "format: 1", "id: TST-001", "kind: mandatory", "---", "Every test names its AC."];

function replace(lines: readonly string[], from: string, to: string): string[] {
  return lines.map((line) => (line === from ? to : line));
}

describe("REQ-002/S-5 check rules and cross-references", () => {
  it("REQ-002/S-5/AC-1 rule file name and id agree", () => {
    const result = checkRule(replace(RULE, "id: TST-001", "id: TST-002"));
    expect(brief(result.problems)).toEqual(["?:3 ID_MISMATCH `id` is TST-002 but the file is TST-001.md"]);
    expect(result.id).toBe("TST-002");
    const valid = checkRule(RULE);
    expect(valid).toEqual({ problems: [], id: "TST-001" });
    expect(checkRule(replace(RULE, "id: TST-001", "id: CODE-1234"), "CODE-1234.md").problems).toEqual([]);
  });

  it("REQ-002/S-5/AC-1 a rule ID is upper-case letters, a dash and three digits", () => {
    for (const id of ["tst-001", "TST-01", "TST-001x", "xTST-001", "5"]) {
      const result = checkRule(replace(RULE, "id: TST-001", `id: ${id}`));
      expect(brief(result.problems), id).toEqual(["?:3 ID_INVALID `id` must be upper-case letters, a dash and at least three digits"]);
      expect(result.id, id).toBeUndefined();
    }
  });

  it("REQ-002/S-5/AC-2 unknown dependency", () => {
    expect(brief(check([story("S-1"), story("S-2", { dependsOn: ["S-7"] })]))).toEqual([
      "stories/S-2.md:7 DEPENDENCY_UNKNOWN unknown story S-7",
    ]);
    expect(check([story("S-1"), story("S-2", { dependsOn: ["S-1"] }), story("S-3", { dependsOn: ["S-1", "S-2"] })])).toEqual([]);
  });

  it("REQ-002/S-5/AC-3 cycle is reported with its path", () => {
    const problems = check([
      story("S-3", { dependsOn: ["S-2"] }),
      story("S-2", { dependsOn: ["S-1"] }),
      story("S-1", { dependsOn: ["S-3"] }),
    ]);
    expect(brief(problems)).toEqual(["stories/S-2.md:7 DEPENDENCY_CYCLE dependency cycle: S-1 → S-3 → S-2 → S-1"]);
  });

  it("REQ-002/S-5/AC-3 self-dependencies and separate cycles are each reported once", () => {
    expect(brief(check([story("S-1", { dependsOn: ["S-1"] })]))).toEqual([
      "stories/S-1.md:7 DEPENDENCY_CYCLE dependency cycle: S-1 → S-1",
    ]);
    const problems = check([
      story("S-10", { dependsOn: ["S-2"] }),
      story("S-2", { dependsOn: ["S-10"] }),
      story("S-3", { dependsOn: ["S-4"] }),
      story("S-4", { dependsOn: ["S-3"] }),
    ]);
    expect(brief(problems)).toEqual([
      "stories/S-10.md:7 DEPENDENCY_CYCLE dependency cycle: S-2 → S-10 → S-2",
      "stories/S-4.md:7 DEPENDENCY_CYCLE dependency cycle: S-3 → S-4 → S-3",
    ]);
  });

  it("REQ-002/S-5/AC-4 unknown rule", () => {
    expect(brief(check([story("S-1", { rules: ["TST-001", "TST-999"] })], ["CODE-404", "CODE-002"]))).toEqual([
      "request.md:8 RULE_UNKNOWN unknown rule CODE-404",
      "stories/S-1.md:8 RULE_UNKNOWN unknown rule TST-999",
    ]);
  });

  it("REQ-002/S-5/AC-5 unknown component", () => {
    expect(brief(check([story("S-1", { component: "web" })], [], ["kernel", "api"]))).toEqual([
      "request.md:7 COMPONENT_UNKNOWN unknown component api",
      "stories/S-1.md:6 COMPONENT_UNKNOWN unknown component web",
    ]);
  });

  it("REQ-002/S-5/AC-5 components are read from the project file", () => {
    const text = ["format: 1", "components:", "  kernel:", "    path: packages/kernel", "  web: {}"].join("\n");
    expect(readProjectComponents(text)).toEqual({ ids: ["kernel", "web"], problems: [] });
  });

  it("REQ-002/S-5/AC-5 a broken request or story file stops only its own reference checks", () => {
    const specs = {
      folder: "REQ-002",
      requestText: "# no front matter",
      stories: [{ fileName: "S-1.md", text: "# none either" }],
      ruleIds: new Set<string>(),
      componentIds: new Set<string>(),
    };
    expect(brief(checkRequestSpecs(specs))).toEqual([
      "request.md:1 FRONT_MATTER_MISSING the file must start with a `---` line",
      "stories/S-1.md:1 FRONT_MATTER_MISSING the file must start with a `---` line",
    ]);
  });

  it("REQ-002/S-5/AC-6 rule contents", () => {
    const bad = [...RULE.slice(0, 3), "kind: optional", "check: ''", "---", ""];
    expect(brief(checkRule(bad).problems)).toEqual([
      "?:4 VALUE_INVALID `kind` must be mandatory or default",
      "?:5 VALUE_INVALID `check` must be a command line",
      "?:6 BODY_EMPTY the rule has no text after its front matter",
    ]);
    const keys = checkRule([RULE[0] ?? "", "id: TST-001", "owner: me", ...RULE.slice(4)]);
    expect(brief(keys.problems)).toEqual([
      "?:1 KEY_MISSING missing key `format`",
      "?:1 KEY_MISSING missing key `kind`",
      "?:3 UNKNOWN_KEY unknown key `owner`",
    ]);
    expect(checkRule(["---", "format: 2", "id: TST-001", "kind: default", 'check: "pnpm lint"', "---", "Text."]).problems.map((p) => p.code)).toEqual([
      "FORMAT_UNSUPPORTED",
    ]);
  });

  it("REQ-002/S-5/AC-7 project file without components", () => {
    const message = "`components` must map component names to settings";
    expect(readProjectComponents("format: 1\n")).toEqual({ ids: [], problems: [{ code: "PROJECT_INVALID", message, line: 1 }] });
    expect(readProjectComponents("components: [kernel]\n").problems.map((p) => p.code)).toEqual(["PROJECT_INVALID"]);
    expect(readProjectComponents("- a\n").problems.map((p) => p.code)).toEqual(["PROJECT_INVALID"]);
  });

  it("REQ-002/S-5/AC-7 invalid YAML in the project file", () => {
    const result = readProjectComponents("format: 1\ncomponents: [unclosed\nother: 2\n");
    expect(result.ids).toEqual([]);
    expect(result.problems.map((p) => [p.code, p.line])).toEqual([["PROJECT_INVALID", 3]]);
    expect(result.problems[0]?.message).not.toContain("\n");
    expect(result.problems[0]?.message.length).toBeGreaterThan(20);
  });
});
