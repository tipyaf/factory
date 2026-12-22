import { describe, expect, it } from "vitest";
import type { Problem } from "../../../src/spec/read.ts";
import { checkRequestSpecs } from "../../../src/spec/references.ts";

/** `## Need`, `## Scope` with a `### Detail` subsection, `## Notes` twice. */
const REQUEST = [
  "---",
  "format: 1",
  "id: REQ-010",
  "type: feature",
  "title: Demo",
  "wave: W0",
  "components: [kernel]",
  "rules: []",
  "---",
  "## Need",
  "Why.",
  "## Scope",
  "- What.",
  "### Detail",
  "More.",
  "## Notes",
  "First notes.",
  "## Notes",
  "Second notes.",
  "## Stories",
  "- S-1 — Story S-1",
].join("\n");

/** Line of the `request_sections` key in the story below. */
const KEY_LINE = 9;

function story(requestSections: string): string {
  return [
    "---",
    "format: 1",
    "id: S-1",
    "request: REQ-010",
    "title: Story S-1",
    "component: kernel",
    "depends_on: []",
    "rules: []",
    `request_sections: ${requestSections}`,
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
  ].join("\n");
}

function check(requestSections: string): readonly Problem[] {
  return checkRequestSpecs({
    folder: "REQ-010",
    requestText: REQUEST,
    stories: [{ fileName: "S-1.md", text: story(requestSections) }],
    ruleIds: new Set(),
    componentIds: new Set(["kernel"]),
  });
}

function brief(problems: readonly Problem[]): string[] {
  return problems.map((problem) => `${problem.path ?? "?"}:${String(problem.line)} ${problem.code} ${problem.message}`);
}

function unknown(heading: string): string {
  return `stories/S-1.md:${String(KEY_LINE)} REQUEST_SECTION_UNKNOWN request section "${heading}" is not a ## heading of request.md`;
}

describe("REQ-050/S-4 a story cites ## headings of its request", () => {
  it("REQ-050/S-4/AC-1 cited ## headings and an empty list pass, any other heading is unknown", () => {
    expect(brief(check("[Need, Scope]"))).toEqual([]);
    expect(brief(check("[]"))).toEqual([]);
    expect(brief(check("[Needs]")), "a renamed heading").toEqual([unknown("Needs")]);
    expect(brief(check("[Detail]")), "a ### heading").toEqual([unknown("Detail")]);
    expect(brief(check("[need]")), "another case").toEqual([unknown("need")]);
    expect(brief(check("[Need, Missing]")), "one known, one missing").toEqual([unknown("Missing")]);
  });

  it("REQ-050/S-4/AC-1 a heading that appears twice in request.md is ambiguous", () => {
    const problems = check("[Notes]");
    expect(problems).toHaveLength(1);
    expect(problems[0]?.code).toBe("REQUEST_SECTION_AMBIGUOUS");
    expect(problems[0]?.path).toBe("stories/S-1.md");
    expect(problems[0]?.line).toBe(KEY_LINE);
    expect(problems[0]?.message).toContain('"Notes"');
  });

  it("REQ-050/S-4/AC-1 a value that is not a list of non-empty texts is VALUE_INVALID", () => {
    for (const value of ["Need", '[Need, ""]']) {
      const problems = check(value);
      expect(problems.map((problem) => `${problem.path ?? "?"}:${String(problem.line)} ${problem.code}`), value).toEqual([
        `stories/S-1.md:${String(KEY_LINE)} VALUE_INVALID`,
      ]);
    }
  });

  it("REQ-050/S-4/AC-1 a ## heading of request.md is not unknown when the request front matter does not parse", () => {
    const broken = ["---", "format: 1", "id: REQ-010", "title: [unclosed", "---", "## Need", "Why.", "## Scope", "- What.", "## Stories", "- S-1 — Story S-1"].join("\n");
    const problems = checkRequestSpecs({
      folder: "REQ-010",
      requestText: broken,
      stories: [{ fileName: "S-1.md", text: story("[Need]") }],
      ruleIds: new Set(),
      componentIds: new Set(["kernel"]),
    });
    expect(problems.map((problem) => problem.code)).toContain("YAML_INVALID");
    expect(brief(problems.filter((problem) => problem.code === "REQUEST_SECTION_UNKNOWN"))).toEqual([]);
  });
});
