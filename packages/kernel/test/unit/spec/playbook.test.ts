import { describe, expect, it } from "vitest";
import { checkProjectSpecs } from "../../../src/spec/check.ts";
import { checkPlaybook } from "../../../src/spec/playbook.ts";
import type { Problem } from "../../../src/spec/read.ts";
import { memoryFs } from "../../support/memory-fs.ts";

const HEADER: Readonly<Record<string, string>> = {
  format: "1",
  agent: "reviewer",
  stage: "build",
  tier: "frontier",
  effort: "high",
  capabilities: "[tool_calls]",
  tools: "[Read, Glob, Grep]",
  fallback: "[]",
  data_ceiling: "internal",
};

const SECTIONS: readonly (readonly [string, string])[] = [
  ["Mission", "Review one story."],
  ["Inputs", "- The diff."],
  ["Steps", "- Read it."],
  ["Outputs", "- Findings."],
  ["Never", "- Edit code."],
];

function playbook(
  header: Readonly<Record<string, string | undefined>> = HEADER,
  sections: readonly (readonly [string, string])[] = SECTIONS,
): string {
  const keys = Object.entries(header).flatMap(([key, value]) => (value === undefined ? [] : [`${key}: ${value}`]));
  const body = sections.flatMap(([title, text]) => (text === "" ? [`## ${title}`] : [`## ${title}`, text]));
  return ["---", ...keys, "---", ...body].join("\n") + "\n";
}

function problemsOf(fileName: string, text: string): readonly Problem[] {
  const result: unknown = checkPlaybook({ fileName, text });
  return Array.isArray(result) ? (result as Problem[]) : (result as { problems: readonly Problem[] }).problems;
}

function codes(problems: readonly Problem[]): string[] {
  return problems.map((problem) => problem.code).sort();
}

describe("REQ-007/S-1 checkPlaybook", () => {
  it("REQ-007/S-1/AC-1 a well-formed playbook with an extra section passes", () => {
    const text = playbook(HEADER, [...SECTIONS, ["Examples", "- One."]]);
    expect(problemsOf("reviewer.md", text)).toEqual([]);
  });

  it("REQ-007/S-1/AC-2 agent mismatch, invalid tier and missing effort are named", () => {
    const text = playbook({ ...HEADER, agent: "review", tier: "huge", effort: undefined });
    const problems = problemsOf("reviewer.md", text);
    expect(codes(problems)).toEqual(["AGENT_MISMATCH", "KEY_MISSING", "VALUE_INVALID"]);
    expect(problems.find((problem) => problem.code === "VALUE_INVALID")?.message).toContain("tier");
    expect(problems.find((problem) => problem.code === "KEY_MISSING")?.message).toContain("effort");
  });

  it("REQ-007/S-1/AC-2 every other header key is checked", () => {
    const text = playbook({
      ...HEADER,
      format: "2",
      stage: "ship",
      effort: "extreme",
      capabilities: "tool_calls",
      tools: "[Read, 3]",
      fallback: "none",
      data_ceiling: "secret",
      owner: "someone",
    });
    const problems = problemsOf("reviewer.md", text);
    expect(codes(problems)).toEqual([
      "FORMAT_UNSUPPORTED",
      "UNKNOWN_KEY",
      "VALUE_INVALID",
      "VALUE_INVALID",
      "VALUE_INVALID",
      "VALUE_INVALID",
      "VALUE_INVALID",
      "VALUE_INVALID",
    ]);
    const invalid = problems.filter((problem) => problem.code === "VALUE_INVALID").map((problem) => problem.message);
    for (const key of ["stage", "effort", "capabilities", "tools", "fallback", "data_ceiling"]) {
      expect(invalid.some((message) => message.includes(key))).toBe(true);
    }
  });

  it("REQ-007/S-1/AC-3 sections out of order and an empty section are reported", () => {
    const text = playbook(HEADER, [
      ["Mission", "Review one story."],
      ["Steps", "- Read it."],
      ["Inputs", "- The diff."],
      ["Outputs", "- Findings."],
      ["Never", ""],
    ]);
    const problems = problemsOf("reviewer.md", text);
    expect(codes(problems)).toEqual(["SECTION_EMPTY", "SECTION_ORDER"]);
    expect(problems.find((problem) => problem.code === "SECTION_ORDER")?.message).toContain("Inputs");
    expect(problems.find((problem) => problem.code === "SECTION_EMPTY")?.message).toContain("Never");
  });

  it("REQ-007/S-1/AC-3 a missing section is reported", () => {
    const text = playbook(HEADER, SECTIONS.filter(([title]) => title !== "Outputs"));
    const problems = problemsOf("reviewer.md", text);
    expect(codes(problems)).toEqual(["SECTION_MISSING"]);
    expect(problems[0]?.message).toContain("Outputs");
  });
});

const PROJECT = "format: 1\ncomponents:\n  kernel:\n    path: packages/kernel\n  web:\n    path: packages/web\n";
const RULE = "---\nformat: 1\nid: TST-001\nkind: mandatory\n---\nTests name their AC.\n";
const REQUEST = [
  "---",
  "format: 1",
  "id: REQ-002",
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
  "- S-1 — First",
].join("\n");
const STORY = [
  "---",
  "format: 1",
  "id: S-1",
  "request: REQ-002",
  "title: First",
  "component: kernel",
  "---",
  "## Behaviour",
  "Does it.",
  "## Acceptance criteria",
  "### AC-1 — Works",
  "Given a",
  "When b",
  "Then c",
  "Level: unit",
].join("\n");

describe("REQ-007/S-1 playbooks in the project checks, in memory", () => {
  const files = {
    "/w/.factory/project.yaml": PROJECT,
    "/w/.factory/rules/TST-001.md": RULE,
    "/w/.factory/requests/REQ-002/request.md": REQUEST,
    "/w/.factory/requests/REQ-002/stories/S-1.md": STORY,
    "/w/packages/kernel/playbooks/developer.md": playbook({ ...HEADER, agent: "developer", effort: undefined }),
    "/w/packages/kernel/playbooks/notes.txt": "ignored",
  };

  it("REQ-007/S-1/AC-4 every component's playbooks are checked when no request is given", async () => {
    const report = await checkProjectSpecs("/w", undefined, memoryFs(files));
    expect(report.problems.map((problem) => `${problem.path ?? "?"} ${problem.code}`)).toEqual([
      "packages/kernel/playbooks/developer.md KEY_MISSING",
    ]);
  });

  it("REQ-007/S-1/AC-4 the checks of one request leave playbooks out", async () => {
    const report = await checkProjectSpecs("/w", "/w/.factory/requests/REQ-002", memoryFs(files));
    expect(report.problems).toEqual([]);
  });
});
