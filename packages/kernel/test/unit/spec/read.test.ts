import { describe, expect, it } from "vitest";
import { parseSpecText, type ReadResult, type SpecFile } from "../../../src/spec/read.ts";

const AC1_LINES = ["---", "id: S-1", "title: X", "---", "## Behaviour", "text"];

function parsed(result: ReadResult): SpecFile {
  if (!result.ok) throw new Error(`expected a parsed file, got ${JSON.stringify(result.problems)}`);
  return result.file;
}

function codesAndLines(result: ReadResult): [string, number][] {
  if (result.ok) throw new Error("expected problems, got a parsed file");
  return result.problems.map((problem) => [problem.code, problem.line]);
}

describe("REQ-002/S-1 read front matter and body with line numbers", () => {
  it("REQ-002/S-1/AC-1 reads keys, body and headings with lines", () => {
    const file = parsed(parseSpecText(AC1_LINES.join("\n")));
    expect(file.frontMatter).toEqual({ id: "S-1", title: "X" });
    expect(file.keyLines["title"]).toBe(3);
    expect(file.keyLines["id"]).toBe(2);
    expect(file.headings).toEqual([{ level: 2, text: "Behaviour", line: 5 }]);
    expect(file.body).toContain("text");
  });

  it("REQ-002/S-1/AC-1 ignores headings inside fenced code blocks", () => {
    const lines = [...AC1_LINES, "```", "## Not a heading", "```", "### Real"];
    const file = parsed(parseSpecText(lines.join("\n")));
    expect(file.headings).toEqual([
      { level: 2, text: "Behaviour", line: 5 },
      { level: 3, text: "Real", line: 10 },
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
    expect(codesAndLines(result)).toEqual([["FRONT_MATTER_MISSING", 1]]);
  });

  it("REQ-002/S-1/AC-4 unclosed front matter", () => {
    const result = parseSpecText(["---", "id: S-1", "## Behaviour", "text"].join("\n"));
    expect(codesAndLines(result)).toContainEqual(["FRONT_MATTER_UNCLOSED", 1]);
  });

  it("REQ-002/S-1/AC-5 invalid YAML is reported at its line", () => {
    const result = parseSpecText(["---", "format: 1", "id: [unclosed", "---", "## Behaviour"].join("\n"));
    expect(codesAndLines(result)).toContainEqual(["YAML_INVALID", 3]);
  });

  it("REQ-002/S-1/AC-5 a duplicate key is invalid YAML", () => {
    const result = parseSpecText(["---", "id: S-1", "title: X", "id: S-2", "---"].join("\n"));
    expect(codesAndLines(result)).toContainEqual(["YAML_INVALID", 4]);
  });

  it("REQ-002/S-1/AC-6 front matter must be a mapping", () => {
    const result = parseSpecText(["---", "- a", "- b", "---", "## Behaviour"].join("\n"));
    expect(codesAndLines(result).map(([code]) => code)).toContain("FRONT_MATTER_NOT_MAP");
  });
});
