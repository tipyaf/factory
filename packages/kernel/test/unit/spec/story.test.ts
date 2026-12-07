import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Problem } from "../../../src/spec/read.ts";
import { checkStorySource } from "../../../src/spec/story.ts";
import { repoRoot } from "../../support/temp-workspace.ts";

const BASE = [
  "---", // 1
  "format: 1", // 2
  "id: S-4", // 3
  "request: REQ-002", // 4
  "title: Demo story", // 5
  "component: kernel", // 6
  "depends_on: [S-1]", // 7
  "rules: [TST-001]", // 8
  "---", // 9
  "## Behaviour", // 10
  "Does something.", // 11
  "", // 12
  "## Acceptance criteria", // 13
  "", // 14
  "### AC-1 — Works", // 15
  "Given a thing", // 16
  "When it runs", // 17
  "Then it works", // 18
  "Level: unit", // 19
];

function replace(lines: readonly string[], from: string, to: string): string[] {
  return lines.map((line) => (line === from ? to : line));
}

function check(lines: readonly string[], fileName = "S-4.md"): readonly Problem[] {
  return checkStorySource({ fileName, requestFolder: "REQ-002", text: lines.join("\n") }).problems;
}

function withCode(problems: readonly Problem[], code: string): readonly Problem[] {
  return problems.filter((problem) => problem.code === code);
}

describe("REQ-002/S-3 check story files", () => {
  it("REQ-002/S-3/AC-1 the delivered REQ-002/S-1 story has no problems", () => {
    const path = join(repoRoot, ".factory", "requests", "REQ-002", "stories", "S-1.md");
    const result = checkStorySource({ fileName: "S-1.md", requestFolder: "REQ-002", text: readFileSync(path, "utf8") });
    expect(result.problems).toEqual([]);
  });

  it("REQ-002/S-3/AC-1 optional keys and sections are accepted", () => {
    const lines = [
      ...BASE.slice(0, 8),
      "predicted_files:",
      "  - packages/kernel/src/spec/story.ts",
      "test_budget: { max_tests_per_ac: 2 }",
      ...BASE.slice(8),
      "",
      "## Out of scope",
      "- Nothing.",
      "",
      "## Notes",
      "None.",
    ];
    expect(check(lines)).toEqual([]);
  });

  it("REQ-002/S-3/AC-2 ID must match the file name", () => {
    const problems = check(replace(BASE, "id: S-4", "id: S-5"));
    expect(withCode(problems, "ID_MISMATCH").map((problem) => problem.line)).toEqual([3]);
  });

  it("REQ-002/S-3/AC-3 request must match the folder", () => {
    const problems = check(replace(BASE, "request: REQ-002", "request: REQ-003"));
    expect(withCode(problems, "REQUEST_MISMATCH").map((problem) => problem.line)).toEqual([4]);
  });

  it("REQ-002/S-3/AC-4 wrong type for a list key", () => {
    const invalid = withCode(check(replace(BASE, "depends_on: [S-1]", "depends_on: S-1")), "VALUE_INVALID");
    expect(invalid).toHaveLength(1);
    expect(invalid[0]?.message).toContain("depends_on");
    expect(invalid[0]?.line).toBe(7);
  });

  it("REQ-002/S-3/AC-4 test budget must be a positive integer", () => {
    const lines = [...BASE.slice(0, 8), "test_budget: { max_tests_per_ac: 0 }", ...BASE.slice(8)];
    const invalid = withCode(check(lines), "VALUE_INVALID");
    expect(invalid.map((problem) => problem.message).join(" ")).toContain("test_budget");
  });

  it("REQ-002/S-3/AC-5 empty behaviour", () => {
    const lines = [...BASE.slice(0, 10), ...BASE.slice(12)];
    const empty = withCode(check(lines), "SECTION_EMPTY");
    expect(empty).toHaveLength(1);
    expect(empty[0]?.message).toContain("Behaviour");
    expect(empty[0]?.line).toBe(10);
  });
});
