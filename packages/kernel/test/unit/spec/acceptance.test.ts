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

function brief(problems: readonly Problem[]): string[] {
  return problems.map((problem) => `${String(problem.line)} ${problem.code} ${problem.message}`);
}

function body(lines: readonly string[]): string[] {
  return brief(checkAcceptanceSection(["### AC-1 — X", ...lines], START).problems);
}

describe("REQ-002/S-4 check acceptance criteria", () => {
  it("REQ-002/S-4/AC-1 parses a well-formed AC", () => {
    const lines = ["### AC-1 — Rejects X", "Given a thing", "When it runs", "Then it fails", "And it says why", "Level: unit"];
    const result = checkAcceptanceSection(lines, START);
    expect(result.problems).toEqual([]);
    expect(result.criteria).toEqual([{ number: 1, title: "Rejects X", level: "unit", source: "need", line: START }]);
  });

  it("REQ-002/S-4/AC-1 accepts prose, blank and indented lines, And lines and a source", () => {
    const lines = [
      "Criteria for this story.",
      "",
      "###  AC-1 — Shows the board",
      "Given a project",
      "Given a user",
      "  And a request",
      "   ",
      "When the board opens",
      "And the user waits",
      "Then the board shows the request",
      "Then the page shows ### as text",
      "Level:e2e",
      "Source:mockup:board/empty",
      "",
      ...ac(2, ["Given a", "When b", "Then c", "Level: integration", "Source: rule:TST-001"]),
      ...ac(3, ["Given a", "When b", "Then c", "Level: unit  ", "Source: need"]),
    ];
    const result = checkAcceptanceSection(lines, START);
    expect(result.problems).toEqual([]);
    expect(result.criteria.map((criterion) => [criterion.number, criterion.title, criterion.level, criterion.source])).toEqual([
      [1, "Shows the board", "e2e", "mockup:board/empty"],
      [2, "Criterion 2", "integration", "rule:TST-001"],
      [3, "Criterion 3", "unit", "need"],
    ]);
  });

  it("REQ-002/S-4/AC-1 a heading without an em dash is rejected", () => {
    const message = "an AC heading must read `AC-<n> — <title>` with an em dash";
    const headings = ["### AC-1 - Rejects X", "### Note AC-1 — X", "### AC-1 — ", "### AC-0 — Zero"];
    for (const heading of headings) {
      const result = checkAcceptanceSection([heading, "Given a", "When b", "Then c", "Level: unit"], START);
      expect(brief(result.problems), heading).toEqual([`${String(START)} AC_HEADING ${message}`]);
      expect(result.criteria).toEqual([]);
    }
  });

  it("REQ-002/S-4/AC-2 numbering gaps", () => {
    const lines = [...ac(1), ...ac(2), ...ac(4), ...ac(5)];
    const ac4Line = START + lines.indexOf("### AC-4 — Criterion 4");
    expect(brief(checkAcceptanceSection(lines, START).problems)).toEqual([`${String(ac4Line)} AC_NUMBERING expected AC-3, found AC-4`]);
  });

  it("REQ-002/S-4/AC-2 a repeated number or a wrong start is rejected", () => {
    expect(brief(checkAcceptanceSection([...ac(1), ...ac(1)], START).problems)).toEqual([
      `${String(START + 6)} AC_NUMBERING expected AC-2, found AC-1`,
    ]);
    expect(brief(checkAcceptanceSection(ac(10), START).problems)).toEqual([`${String(START)} AC_NUMBERING expected AC-1, found AC-10`]);
  });

  it("REQ-002/S-4/AC-3 two When lines", () => {
    expect(body(["Given a", "When b", "When c", "Then d", "Level: unit"])).toEqual([
      `${String(START + 3)} AC_STRUCTURE only one \`When\` line is allowed, found \`When c\``,
    ]);
  });

  it("REQ-002/S-4/AC-3 the first offending line is reported, once per AC", () => {
    const cases: [readonly string[], number, string][] = [
      [["When b", "Then c", "Level: unit"], 1, "an AC starts with a `Given` line, found `When b`"],
      [["Given a", "Then c", "Level: unit"], 2, "expected `Given`, `And` or `When`, found `Then c`"],
      [["Given a", "When b", "Level: unit"], 3, "expected `And` or `Then`, found `Level: unit`"],
      [["Given a", "When b", "Then c", "The Level: unit"], 4, "expected `Then`, `And` or `Level:`, found `The Level: unit`"],
      [["Given a", "When b", "Then c", "Level: unit", "Then d"], 5, "expected `Source:` or the next AC, found `Then d`"],
      [["Given a", "When b", "Then c", "Level: unit", "Source: need", "Note"], 6, "nothing may follow `Source:`, found `Note`"],
      [["Given a", "Prose", "Prose again", "When b"], 2, "expected `Given`, `And` or `When`, found `Prose`"],
    ];
    for (const [lines, offset, message] of cases) {
      expect(body(lines), message).toEqual([`${String(START + offset)} AC_STRUCTURE ${message}`]);
    }
  });

  it("REQ-002/S-4/AC-4 missing level", () => {
    expect(body(["Given a", "When b", "Then c"])).toEqual([`${String(START)} AC_STRUCTURE missing \`Level:\` line`]);
  });

  it("REQ-002/S-4/AC-4 every missing line is named", () => {
    expect(body([])).toEqual([`${String(START)} AC_STRUCTURE missing \`Given\` line`]);
    expect(body(["Given a"])).toEqual([`${String(START)} AC_STRUCTURE missing \`When\` line`]);
    expect(body(["Given a", "When b", "And c"])).toEqual([`${String(START)} AC_STRUCTURE missing \`Then\` line`]);
  });

  it("REQ-002/S-4/AC-5 unknown level", () => {
    const lines = ac(1, ["Given a", "When b", "Then c", "Level: smoke"]);
    const result = checkAcceptanceSection(lines, START);
    expect(brief(result.problems)).toEqual([`${String(START + 4)} AC_LEVEL level \`smoke\` is not one of unit, integration, e2e`]);
    expect(result.criteria[0]?.level).toBeNull();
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

  it("REQ-002/S-4/AC-5 sources must be need, a mockup state or a rule", () => {
    for (const source of ["someone", "need-more", "xneed", "mockup:board", "mockup:a/b/c", "rule:tst-1", "rule:TST-1x"]) {
      expect(body(["Given a", "When b", "Then c", "Level: unit", `Source: ${source}`]), source).toEqual([
        `${String(START + 5)} AC_SOURCE source \`${source}\` must be need, mockup:<screen>/<state> or rule:<RULE-ID>`,
      ]);
    }
  });

  it("REQ-002/S-4/AC-6 no AC at all", () => {
    const result = checkAcceptanceSection(["", "Some prose only.", ""], START);
    expect(brief(result.problems)).toEqual([`${String(START - 1)} AC_NONE the section has no acceptance criterion`]);
    expect(result.criteria).toEqual([]);
    expect(withCode(checkAcceptanceSection([], 1).problems, "AC_NONE").map((problem) => problem.line)).toEqual([1]);
  });
});
