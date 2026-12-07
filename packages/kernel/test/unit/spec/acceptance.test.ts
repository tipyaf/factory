import { describe, expect, it } from "vitest";
import { checkAcceptanceSection } from "../../../src/spec/acceptance.ts";
import type { Problem } from "../../../src/spec/read.ts";
import { checkStorySource } from "../../../src/spec/story.ts";

const START = 20;

function ac(number: number, body: readonly string[] = ["Given a", "When b", "Then c", "Level: unit"]): string[] {
  return [`### AC-${String(number)} — Criterion ${String(number)}`, ...body, ""];
}

function withCode(problems: readonly Problem[], code: string): readonly Problem[] {
  return problems.filter((problem) => problem.code === code);
}

describe("REQ-002/S-4 check acceptance criteria", () => {
  it("REQ-002/S-4/AC-1 parses a well-formed AC", () => {
    const lines = ["### AC-1 — Rejects X", "Given a thing", "When it runs", "Then it fails", "And it says why", "Level: unit"];
    const result = checkAcceptanceSection(lines, START);
    expect(result.problems).toEqual([]);
    expect(result.criteria).toEqual([{ number: 1, title: "Rejects X", level: "unit", source: "need", line: START }]);
  });

  it("REQ-002/S-4/AC-1 accepts prose, blank lines, And lines and a source", () => {
    const lines = [
      "Criteria for this story.",
      "",
      "### AC-1 — Shows the board",
      "Given a project",
      "And a request",
      "",
      "When the board opens",
      "And the user waits",
      "Then the board shows the request",
      "Level: e2e",
      "Source: mockup:board/empty",
      "",
      ...ac(2, ["Given a", "When b", "Then c", "Level: integration", "Source: rule:TST-001"]),
    ];
    const result = checkAcceptanceSection(lines, START);
    expect(result.problems).toEqual([]);
    expect(result.criteria.map((criterion) => [criterion.number, criterion.level, criterion.source])).toEqual([
      [1, "e2e", "mockup:board/empty"],
      [2, "integration", "rule:TST-001"],
    ]);
  });

  it("REQ-002/S-4/AC-1 a heading without an em dash is rejected", () => {
    const lines = ["### AC-1 - Rejects X", "Given a", "When b", "Then c", "Level: unit"];
    expect(withCode(checkAcceptanceSection(lines, START).problems, "AC_HEADING").map((p) => p.line)).toEqual([START]);
  });

  it("REQ-002/S-4/AC-2 numbering gaps", () => {
    const lines = [...ac(1), ...ac(2), ...ac(4)];
    const ac4Line = START + lines.indexOf("### AC-4 — Criterion 4");
    const numbering = withCode(checkAcceptanceSection(lines, START).problems, "AC_NUMBERING");
    expect(numbering.map((problem) => problem.line)).toEqual([ac4Line]);
  });

  it("REQ-002/S-4/AC-2 a repeated number is rejected", () => {
    const lines = [...ac(1), ...ac(1)];
    const numbering = withCode(checkAcceptanceSection(lines, START).problems, "AC_NUMBERING");
    expect(numbering.map((problem) => problem.line)).toEqual([START + 6]);
  });

  it("REQ-002/S-4/AC-3 two When lines", () => {
    const lines = ac(1, ["Given a", "When b", "When c", "Then d", "Level: unit"]);
    const structure = withCode(checkAcceptanceSection(lines, START).problems, "AC_STRUCTURE");
    expect(structure.map((problem) => problem.line)).toEqual([START + 3]);
  });

  it("REQ-002/S-4/AC-4 missing level", () => {
    const lines = ac(1, ["Given a", "When b", "Then c"]);
    const structure = withCode(checkAcceptanceSection(lines, START).problems, "AC_STRUCTURE");
    expect(structure).toHaveLength(1);
    expect(structure[0]?.message).toContain("Level:");
  });

  it("REQ-002/S-4/AC-5 unknown level", () => {
    const lines = ac(1, ["Given a", "When b", "Then c", "Level: smoke"]);
    expect(withCode(checkAcceptanceSection(lines, START).problems, "AC_LEVEL").map((p) => p.line)).toEqual([START + 4]);
  });

  it("REQ-002/S-4/AC-5 unknown level and bad source in a story file", () => {
    const text = [
      "---",
      "format: 1",
      "id: S-1",
      "request: REQ-002",
      "title: Demo",
      "component: kernel",
      "---",
      "## Behaviour",
      "Does it.",
      "",
      "## Acceptance criteria",
      "### AC-1 — Works",
      "Given a",
      "When b",
      "Then c",
      "Level: smoke",
      "Source: someone",
    ].join("\n");
    const problems = checkStorySource({ fileName: "S-1.md", requestFolder: "REQ-002", text }).problems;
    expect(problems.map((problem) => [problem.code, problem.line])).toEqual([
      ["AC_LEVEL", 16],
      ["AC_SOURCE", 17],
    ]);
  });

  it("REQ-002/S-4/AC-6 no AC at all", () => {
    const result = checkAcceptanceSection(["", "Some prose only.", ""], START);
    expect(result.problems.map((problem) => problem.code)).toEqual(["AC_NONE"]);
    expect(result.criteria).toEqual([]);
  });
});
