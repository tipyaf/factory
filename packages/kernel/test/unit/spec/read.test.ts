import { describe, expect, it } from "vitest";
import { parseSpecText, type Problem, type ReadResult, type SpecFile } from "../../../src/spec/read.ts";

const AC1_LINES = ["---", "id: S-1", "title: X", "---", "## Behaviour", "text"];

function parsed(result: ReadResult): SpecFile {
  if (!result.ok) throw new Error(`expected a parsed file, got ${JSON.stringify(result.problems)}`);
  return result.file;
}

function problems(result: ReadResult): readonly Problem[] {
  if (result.ok) throw new Error("expected problems, got a parsed file");
  return result.problems;
}

function codesAndLines(result: ReadResult): [string, number][] {
  return problems(result).map((problem) => [problem.code, problem.line]);
}

describe("REQ-002/S-1 read front matter and body with line numbers", () => {
  it("REQ-002/S-1/AC-1 reads keys, body and headings with lines", () => {
    const file = parsed(parseSpecText(AC1_LINES.join("\n")));
    expect(file.frontMatter).toEqual({ id: "S-1", title: "X" });
    expect(file.keyLines).toEqual({ id: 2, title: 3 });
    expect(file.headings).toEqual([{ level: 2, text: "Behaviour", line: 5 }]);
    expect(file.body).toBe("## Behaviour\ntext");
    expect(file.bodyLine).toBe(5);
    expect(file.lines).toEqual(AC1_LINES);
  });

  it("REQ-002/S-1/AC-1 ignores headings inside fenced code blocks and YAML comments", () => {
    const lines = [
      "---", // 1
      "# a YAML comment", // 2
      "id: S-1", // 3
      "---", // 4
      "##  Two spaces  ", // 5
      "Use ```inline``` code.", // 6
      "## After inline", // 7
      "```", // 8
      "~~~", // 9
      "## Hidden", // 10
      "```", // 11
      "#### Level four", // 12
      "####### Seven is not a heading", // 13
      "##No space", // 14
    ];
    const file = parsed(parseSpecText(lines.join("\n")));
    expect(file.keyLines).toEqual({ id: 3 });
    expect(file.headings).toEqual([
      { level: 2, text: "Two spaces", line: 5 },
      { level: 2, text: "After inline", line: 7 },
      { level: 4, text: "Level four", line: 12 },
    ]);
  });

  it("REQ-002/S-1/AC-2 Windows line endings give the same result", () => {
    const unix = parseSpecText(AC1_LINES.join("\n") + "\n");
    const windows = parseSpecText(AC1_LINES.join("\r\n") + "\r\n");
    expect(windows).toEqual(unix);
    expect(parsed(windows).body).not.toContain("\r");
  });

  it("REQ-002/S-1/AC-3 missing front matter", () => {
    const result = parseSpecText(["# Title", "", "text"].join("\n"));
    expect(problems(result)).toEqual([
      { code: "FRONT_MATTER_MISSING", message: "the file must start with a `---` line", line: 1 },
    ]);
  });

  it("REQ-002/S-1/AC-4 unclosed front matter", () => {
    const result = parseSpecText(["---", "id: S-1", "## Behaviour", "text"].join("\n"));
    expect(problems(result)).toEqual([
      { code: "FRONT_MATTER_UNCLOSED", message: "no closing `---` line after the front matter", line: 1 },
    ]);
  });

  it("REQ-002/S-1/AC-5 invalid YAML is reported at its line", () => {
    const result = parseSpecText(["---", "format: 1", "id: [unclosed", "---", "## Behaviour"].join("\n"));
    expect(codesAndLines(result)).toEqual([["YAML_INVALID", 3]]);
    const message = problems(result)[0]?.message ?? "";
    expect(message).not.toContain("\n");
    expect(message.length).toBeGreaterThan(20);
  });

  it("REQ-002/S-1/AC-5 a duplicate key is invalid YAML", () => {
    const result = parseSpecText(["---", "id: S-1", "title: X", "id: S-2", "---"].join("\n"));
    expect(codesAndLines(result)).toEqual([["YAML_INVALID", 4]]);
  });

  it("REQ-002/S-1/AC-5 an alias without its anchor, or one that expands too much, is invalid YAML", () => {
    expect(codesAndLines(parseSpecText(["---", "id: S-1", "wave: *w", "---"].join("\n")))).toEqual([["YAML_INVALID", 3]]);
    const bomb = ["a: &a [x, x, x, x, x, x, x, x, x, x]", ...["b", "c", "d"].map((key, index) => `${key}: &${key} [${Array.from({ length: 10 }, () => `*${"abc"[index] ?? ""}`).join(", ")}]`)];
    expect(codesAndLines(parseSpecText(["---", ...bomb, "---"].join("\n")))).toEqual([["YAML_INVALID", 2]]);
  });

  it("REQ-002/S-1/AC-6 front matter must be a mapping", () => {
    expect(problems(parseSpecText(["---", "- a", "- b", "---", "## Behaviour"].join("\n")))).toEqual([
      { code: "FRONT_MATTER_NOT_MAP", message: "the front matter must be a mapping of keys to values", line: 2 },
    ]);
    expect(codesAndLines(parseSpecText(["---", "---", "text"].join("\n")))).toEqual([["FRONT_MATTER_NOT_MAP", 2]]);
  });
});
