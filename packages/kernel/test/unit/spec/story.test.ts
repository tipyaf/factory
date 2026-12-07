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

function brief(problems: readonly Problem[]): string[] {
  return problems.map((problem) => `${String(problem.line)} ${problem.code} ${problem.message}`);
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
      "test_budget: { max_tests_per_ac: 1 }",
      ...BASE.slice(8),
      "",
      "## Out of scope",
      "- Nothing.",
      "",
      "## Notes",
      "None.",
    ];
    const result = checkStorySource({ fileName: "S-4.md", requestFolder: "REQ-002", text: lines.join("\n") });
    expect(result.problems).toEqual([]);
    expect(result.summary).toEqual({
      id: "S-4",
      component: { id: "kernel", line: 6 },
      dependsOn: [{ id: "S-1", line: 7 }],
      rules: [{ id: "TST-001", line: 8 }],
      criteria: [{ number: 1, title: "Works", level: "unit", source: "need", line: 18 }],
    });
  });

  it("REQ-002/S-3/AC-1 every required key is checked", () => {
    for (const key of ["format", "id", "request", "title", "component"]) {
      const lines = BASE.filter((line) => !line.startsWith(`${key}:`));
      expect(brief(check(lines)), key).toEqual([`1 KEY_MISSING missing key \`${key}\``]);
    }
    const noComponent = checkStorySource({
      fileName: "S-4.md",
      requestFolder: "REQ-002",
      text: BASE.filter((line) => !line.startsWith("component:")).join("\n"),
    });
    expect(noComponent.summary?.component).toBeUndefined();
  });

  it("REQ-002/S-3/AC-2 ID must match the file name", () => {
    expect(brief(check(replace(BASE, "id: S-4", "id: S-5")))).toEqual(["3 ID_MISMATCH `id` is S-5 but the file is S-4.md"]);
    for (const id of ["S-0", "s-4", "S-4a", "XS-4", "4"]) {
      expect(brief(check(replace(BASE, "id: S-4", `id: ${id}`))), id).toEqual(["3 ID_INVALID `id` must be `S-<n>`"]);
    }
    expect(check(replace(BASE, "id: S-4", "id: S-10"), "S-10.md")).toEqual([]);
  });

  it("REQ-002/S-3/AC-3 request must match the folder", () => {
    expect(brief(check(replace(BASE, "request: REQ-002", "request: REQ-003")))).toEqual([
      "4 REQUEST_MISMATCH `request` is REQ-003 but the story is in REQ-002",
    ]);
    expect(brief(check(replace(BASE, "request: REQ-002", "request: [REQ-002]")))).toEqual([
      '4 REQUEST_MISMATCH `request` is ["REQ-002"] but the story is in REQ-002',
    ]);
  });

  it("REQ-002/S-3/AC-4 wrong type for a list key", () => {
    const cases: [string, string, string][] = [
      ["depends_on: [S-1]", "depends_on: S-1", "7 VALUE_INVALID `depends_on` must be a list of story IDs"],
      ["rules: [TST-001]", "rules: TST-001", "8 VALUE_INVALID `rules` must be a list of rule IDs"],
      ["title: Demo story", "title: ''", "5 VALUE_INVALID `title` must be a non-empty text"],
      ["component: kernel", "component: [kernel]", "6 VALUE_INVALID `component` must be a component name"],
      ["rules: [TST-001]", "predicted_files: 3", "8 VALUE_INVALID `predicted_files` must be a list of paths"],
    ];
    for (const [from, to, expected] of cases) {
      expect(brief(check(replace(BASE, from, to))), to).toEqual([expected]);
    }
  });

  it("REQ-002/S-3/AC-4 test budget must be a positive integer", () => {
    const expected = "8 VALUE_INVALID `test_budget` must be `{ max_tests_per_ac: <positive integer> }`";
    const budgets = [
      "{ max_tests_per_ac: 0 }",
      "{ max_tests_per_ac: 1.5 }",
      '{ max_tests_per_ac: "3" }',
      "{ max_tests_per_ac: 2, extra: 1 }",
      "{ other: 2 }",
      "[3]",
      "3",
      "null",
    ];
    for (const budget of budgets) {
      expect(brief(check(replace(BASE, "rules: [TST-001]", `test_budget: ${budget}`))), budget).toEqual([expected]);
    }
  });

  it("REQ-002/S-3/AC-5 empty behaviour", () => {
    const direct = [...BASE.slice(0, 10), ...BASE.slice(12)];
    expect(brief(check(direct))).toEqual(["10 SECTION_EMPTY section `Behaviour` is empty"]);
    const blank = [...BASE.slice(0, 10), "", "   ", ...BASE.slice(12)];
    expect(brief(check(blank))).toEqual(["10 SECTION_EMPTY section `Behaviour` is empty"]);
  });
});
