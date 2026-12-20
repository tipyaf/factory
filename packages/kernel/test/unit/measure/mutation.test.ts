import { describe, expect, it } from "vitest";
import { readEquivalents, scoreMutants } from "../../../src/measure/mutation.ts";

const FILE = "packages/kernel/src/a.ts";

interface Mutant {
  readonly mutatorName: string;
  readonly replacement: string;
  readonly status: string;
  readonly location: { readonly start: { readonly line: number; readonly column: number }; readonly end: { readonly line: number; readonly column: number } };
}

function mutant(line: number, status: string, mutatorName = "ConditionalExpression", replacement = "true"): Mutant {
  return { mutatorName, replacement, status, location: { start: { line, column: 1 }, end: { line, column: 10 } } };
}

/** The text of each line is its own: `if (line30) return true;` on line 30. */
function lineText(line: number): string {
  return `if (line${String(line)}) return true;`;
}

const SOURCE = Array.from({ length: 45 }, (_, i) => `  ${lineText(i + 1)}`).join("\n");

function report(mutants: readonly Mutant[]) {
  return { schemaVersion: "1", thresholds: { high: 80, low: 60 }, files: { [FILE]: { language: "typescript", source: SOURCE, mutants } } };
}

const MIXED = report([
  ...Array.from({ length: 8 }, (_, i) => mutant(i + 1, "Killed")),
  mutant(20, "Timeout"),
  mutant(30, "Survived"),
  mutant(40, "NoCoverage"),
  mutant(41, "NoCoverage"),
]);

const ENTRY = { file: FILE, line: 30, text: lineText(30), mutator: "ConditionalExpression", replacement: "true", reason: "Both branches return the same value." };

describe("REQ-008/S-8 equivalent mutants", () => {
  it("REQ-008/S-8/AC-1 leaves a matched survived mutant out of the score", () => {
    const result = scoreMutants(MIXED, [ENTRY]);
    expect(Math.round(result.score * 100) / 100).toBe(81.82);
    expect(result.equivalents).toBe(1);
    expect(result.problems).toEqual([]);
  });

  it("REQ-008/S-8/AC-1 an entry with another replacement does not match", () => {
    const result = scoreMutants(MIXED, [{ ...ENTRY, replacement: "false" }]);
    expect(result.equivalents).toBe(0);
    expect(Math.round(result.score * 100) / 100).toBe(75);
  });

  it("REQ-008/S-8/AC-1 the score is 100 when every mutant left is equivalent", () => {
    const result = scoreMutants(report([mutant(30, "Survived")]), [ENTRY]);
    expect(result.score).toBe(100);
    expect(result.equivalents).toBe(1);
  });

  it("REQ-008/S-8/AC-2 reports an entry matching a killed mutant only as stale", () => {
    const result = scoreMutants(MIXED, [{ ...ENTRY, line: 3, text: lineText(3) }]);
    expect(result.equivalents).toBe(0);
    expect(result.problems.map((p: { code: string }) => p.code)).toEqual(["EQUIVALENT_STALE"]);
  });

  it("REQ-008/S-8/AC-2 an entry matching a no coverage mutant is not stale", () => {
    const result = scoreMutants(MIXED, [{ ...ENTRY, line: 40, text: lineText(40) }]);
    expect(result.equivalents).toBe(1);
    expect(result.problems).toEqual([]);
  });

  it("REQ-008/S-8/AC-3 reports a missing mutator and a short reason with their lines", () => {
    const text = [
      "format: 1",
      "mutants:",
      `  - file: ${FILE}`,
      "    line: 12",
      "    text: if (line12) return true;",
      "    replacement: \"true\"",
      "    reason: Both branches return the same value.",
      `  - file: ${FILE}`,
      "    line: 14",
      "    text: if (line14) return true;",
      "    mutator: ConditionalExpression",
      "    replacement: \"true\"",
      "    reason: \"  same  \"",
      "",
    ].join("\n");
    const result = readEquivalents(text);
    const found = result.problems.map((p: { code: string; line?: number }) => ({ code: p.code, line: p.line }));
    expect(found).toEqual(
      expect.arrayContaining([
        { code: "EQUIVALENT_INVALID", line: 3 },
        { code: "EQUIVALENT_NO_REASON", line: 8 },
      ]),
    );
    expect(found).toHaveLength(2);
  });

  it("REQ-008/S-8/AC-3 accepts a complete entry with a reason", () => {
    const text = [
      "format: 1",
      "mutants:",
      `  - file: ${FILE}`,
      "    line: 30",
      "    text: if (line30) return true;",
      "    mutator: ConditionalExpression",
      "    replacement: \"true\"",
      "    reason: Both branches return the same value.",
      "",
    ].join("\n");
    const result = readEquivalents(text);
    expect(result.problems).toEqual([]);
    expect(result.entries).toEqual([ENTRY]);
  });
});
