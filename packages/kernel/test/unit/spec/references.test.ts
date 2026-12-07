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

function request(storyIds: readonly string[], rules: readonly string[] = []): string {
  return [
    "---",
    "format: 1",
    "id: REQ-002",
    "type: feature",
    "title: Demo",
    "wave: W0",
    "components: [kernel]",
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

function check(stories: readonly StoryText[], requestRules: readonly string[] = []): readonly Problem[] {
  return checkRequestSpecs({
    folder: "REQ-002",
    requestText: request(
      stories.map((item) => item.fileName.replace(".md", "")),
      requestRules,
    ),
    stories,
    ruleIds: new Set(["TST-001", "CODE-002"]),
    componentIds: new Set(["kernel"]),
  });
}

function withCode(problems: readonly Problem[], code: string): readonly Problem[] {
  return problems.filter((problem) => problem.code === code);
}

const RULE = ["---", "format: 1", "id: TST-001", "kind: mandatory", "---", "Every test names its AC."];

describe("REQ-002/S-5 check rules and cross-references", () => {
  it("REQ-002/S-5/AC-1 rule file name and id agree", () => {
    const lines = RULE.map((line) => (line === "id: TST-001" ? "id: TST-002" : line));
    const result = checkRuleSource({ fileName: "TST-001.md", text: lines.join("\n") });
    expect(withCode(result.problems, "ID_MISMATCH").map((problem) => problem.line)).toEqual([3]);
  });

  it("REQ-002/S-5/AC-1 a valid rule passes; a bad kind and an empty body do not", () => {
    expect(checkRuleSource({ fileName: "TST-001.md", text: RULE.join("\n") }).problems).toEqual([]);
    const bad = [...RULE.slice(0, 3), "kind: optional", 'check: "pnpm lint"', "---", ""];
    const codes = checkRuleSource({ fileName: "TST-001.md", text: bad.join("\n") }).problems.map((p) => p.code);
    expect(codes.sort()).toEqual(["BODY_EMPTY", "VALUE_INVALID"]);
  });

  it("REQ-002/S-5/AC-2 unknown dependency", () => {
    const problems = check([story("S-1"), story("S-2", { dependsOn: ["S-7"] })]);
    const unknown = withCode(problems, "DEPENDENCY_UNKNOWN");
    expect(unknown).toHaveLength(1);
    expect(unknown[0]?.message).toContain("S-7");
    expect(unknown[0]?.path).toBe("stories/S-2.md");
    expect(unknown[0]?.line).toBe(7);
  });

  it("REQ-002/S-5/AC-3 cycle is reported with its path", () => {
    const problems = check([
      story("S-1", { dependsOn: ["S-3"] }),
      story("S-2", { dependsOn: ["S-1"] }),
      story("S-3", { dependsOn: ["S-2"] }),
    ]);
    const cycles = withCode(problems, "DEPENDENCY_CYCLE");
    expect(cycles).toHaveLength(1);
    expect(cycles[0]?.message).toContain("S-1 → S-3 → S-2 → S-1");
  });

  it("REQ-002/S-5/AC-3 a story depending on itself is a cycle", () => {
    const cycles = withCode(check([story("S-1", { dependsOn: ["S-1"] })]), "DEPENDENCY_CYCLE");
    expect(cycles).toHaveLength(1);
    expect(cycles[0]?.message).toContain("S-1 → S-1");
  });

  it("REQ-002/S-5/AC-4 unknown rule", () => {
    const problems = check([story("S-1", { rules: ["TST-001", "TST-999"] })], ["CODE-404"]);
    const unknown = withCode(problems, "RULE_UNKNOWN");
    expect(unknown.map((problem) => [problem.path, problem.message.includes("TST-999") || problem.message.includes("CODE-404")])).toEqual([
      ["request.md", true],
      ["stories/S-1.md", true],
    ]);
  });

  it("REQ-002/S-5/AC-5 unknown component", () => {
    const unknown = withCode(check([story("S-1", { component: "web" })]), "COMPONENT_UNKNOWN");
    expect(unknown).toHaveLength(1);
    expect(unknown[0]?.message).toContain("web");
    expect(unknown[0]?.path).toBe("stories/S-1.md");
  });

  it("REQ-002/S-5/AC-5 components are read from the project file", () => {
    const text = ["format: 1", "components:", "  kernel:", "    path: packages/kernel"].join("\n");
    expect(readProjectComponents(text)).toEqual({ ids: ["kernel"], problems: [] });
  });
});
