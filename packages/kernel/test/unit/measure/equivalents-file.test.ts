import { describe, expect, it } from "vitest";
import { parseDocument } from "yaml";
import { EQUIVALENT_FILE, readEquivalents, scoreMutants } from "../../../src/measure/mutation.ts";

const NEEDS = "an entry needs file, text, mutator, replacement and reason";
const SHORT = "the reason must have at least 10 characters";

function found(problems: readonly { code: string; message: string; line?: number }[]) {
  return problems.map((p) => ({ code: p.code, message: p.message, line: p.line }));
}

interface Mutant {
  readonly mutatorName: string;
  readonly replacement?: string;
  readonly status: string;
  readonly location: { readonly start: { readonly line: number; readonly column: number }; readonly end: { readonly line: number; readonly column: number } };
}

function mutant(line: number, status: string, mutatorName: string, replacement?: string): Mutant {
  const location = { start: { line, column: 1 }, end: { line, column: 10 } };
  return replacement === undefined ? { mutatorName, status, location } : { mutatorName, replacement, status, location };
}

describe("REQ-019/S-1 the equivalents file", () => {
  it("REQ-019/S-1/AC-1 invalid YAML gives the first line of its error at its line", () => {
    const text = "format: 1\nmutants: [\n";
    const error = parseDocument(text).errors[0];
    const firstLine = error?.message.split("\n")[0] ?? "";
    expect(firstLine).not.toBe("");
    const result = readEquivalents(text);
    expect(result.entries).toEqual([]);
    expect(found(result.problems)).toEqual([{ code: "EQUIVALENT_INVALID", message: firstLine, line: 3 }]);
  });

  it("REQ-019/S-1/AC-1 a file of the wrong shape says why, where, and holds no entries", () => {
    const cases: readonly (readonly [string, string, number])[] = [
      ["- a\n", "the file must be a mapping with `format` and `mutants`", 1],
      ["format: 2\nmutants: []\n", "`format` must be 1", 1],
      ["format: 1\n", "`mutants` must be a list", 1],
      ["format: 1\nmutants: {}\n", "`mutants` must be a list", 2],
    ];
    for (const [text, message, line] of cases) {
      const result = readEquivalents(text);
      expect(result.entries, text).toEqual([]);
      expect(found(result.problems), text).toEqual([{ code: "EQUIVALENT_INVALID", message, line }]);
    }
    expect(EQUIVALENT_FILE).toBe(".factory/mutation/equivalent.yaml");
  });

  it("REQ-019/S-1/AC-2 names each incomplete entry at its line and keeps the complete one", () => {
    const text = [
      "format: 1",
      "mutants:",
      "  - null",
      "  - [a]",
      '  - { file: 3, line: 3, text: "t", mutator: M, replacement: "r", reason: "long enough reason" }',
      '  - { file: a.ts, line: "3", text: "t", mutator: M, replacement: "r", reason: "long enough reason" }',
      '  - { file: a.ts, line: 3.5, text: "t", mutator: M, replacement: "r", reason: "long enough reason" }',
      '  - { file: a.ts, line: 3, text: "t", replacement: "r", reason: "long enough reason" }',
      '  - { file: a.ts, line: 3, text: "t", mutator: M, replacement: 3, reason: "long enough reason" }',
      "  - { file: a.ts, line: 3, text: t, mutator: M, replacement: \"r\", reason: 3 }",
      '  - { file: a.ts, line: 3, text: "t", mutator: M, replacement: "r", reason: "012345678" }',
      '  - { file: a.ts, line: 3, text: "t", mutator: M, replacement: "r", reason: "        x " }',
      '  - { file: a.ts, line: 3, text: "t", mutator: M, replacement: "r", reason: "0123456789" }',
      "",
    ].join("\n");
    const result = readEquivalents(text);
    expect(result.entries).toEqual([{ file: "a.ts", line: 3, text: "t", mutator: "M", replacement: "r", reason: "0123456789" }]);
    expect(result.problems.map((p) => ({ code: p.code, line: p.line }))).toEqual([
      ...[3, 4, 5, 6, 7, 8, 9, 10].map((line) => ({ code: "EQUIVALENT_INVALID", line })),
      { code: "EQUIVALENT_NO_REASON", line: 11 },
      { code: "EQUIVALENT_NO_REASON", line: 12 },
    ]);
    const missing = found(result.problems).filter((p) => p.line !== undefined && [3, 4, 5, 8, 9, 10].includes(p.line));
    expect(missing.map((p) => p.message)).toEqual(Array.from({ length: 6 }, () => NEEDS));
    expect(found(result.problems).filter((p) => p.code === "EQUIVALENT_NO_REASON").map((p) => p.message)).toEqual([SHORT, SHORT]);
  });

  it("REQ-019/S-1/AC-3 reads a file written with Windows line breaks", () => {
    const text = [
      "format: 1",
      "mutants:",
      "  - file: a.ts",
      "    line: 3",
      "    text: const a = x;",
      "    mutator: StringLiteral",
      '    replacement: "x"',
      "    reason: the same either way",
      "  - {}",
      "",
    ].join("\r\n");
    const result = readEquivalents(text);
    expect(result.entries).toEqual([{ file: "a.ts", line: 3, text: "const a = x;", mutator: "StringLiteral", replacement: "x", reason: "the same either way" }]);
    expect(result.problems.map((p) => ({ code: p.code, line: p.line }))).toEqual([{ code: "EQUIVALENT_INVALID", line: 9 }]);
  });

  const LINE_3 = 'const a = x ?? "";';
  const LINE_9 = 'const b = y ?? "";';
  const SOURCE = ["// 1", "// 2", LINE_3, "// 4", "// 5", "// 6", "// 7", "// 8", LINE_9, ""].join("\n");
  const REPORT = {
    schemaVersion: "1",
    thresholds: { high: 80, low: 60 },
    files: {
      "a.ts": {
        language: "typescript",
        source: SOURCE,
        mutants: [mutant(3, "Survived", "StringLiteral", '""'), mutant(3, "NoCoverage", "BlockStatement"), mutant(9, "Killed", "StringLiteral", '""')],
      },
      "b.ts": { language: "typescript", source: SOURCE, mutants: [mutant(3, "Survived", "StringLiteral", '""')] },
    },
  };
  const REASON = "the same either way";

  it("REQ-019/S-1/AC-4 an entry matches only the mutant of its own file, line, mutator and replacement", () => {
    const result = scoreMutants(REPORT, [{ file: "a.ts", line: 3, text: LINE_3, mutator: "StringLiteral", replacement: '""', reason: REASON }]);
    expect(result.equivalents).toBe(1);
    expect(result.problems).toEqual([]);
  });

  it("REQ-019/S-1/AC-4 a mutant without replacement reads as empty and an entry on a killed mutant is stale", () => {
    const result = scoreMutants(REPORT, [
      { file: "a.ts", line: 3, text: LINE_3, mutator: "BlockStatement", replacement: "", reason: REASON },
      { file: "a.ts", line: 9, text: LINE_9, mutator: "StringLiteral", replacement: '""', reason: REASON },
    ]);
    expect(result.equivalents).toBe(1);
    expect(result.problems.map((p: { code: string; message: string; line?: number; path?: string }) => ({ code: p.code, message: p.message, line: p.line, path: p.path }))).toEqual([
      { code: "EQUIVALENT_STALE", message: `no surviving mutant matches StringLiteral on "${LINE_9}"`, line: 9, path: "a.ts" },
    ]);
  });
});
