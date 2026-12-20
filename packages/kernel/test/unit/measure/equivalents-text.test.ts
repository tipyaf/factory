import { describe, expect, it } from "vitest";
import { readEquivalents, scoreMutants } from "../../../src/measure/mutation.ts";

const NEEDS = "an entry needs file, text, mutator, replacement and reason";
const REASON = "the same either way";
const STRYKER_TEXT = '"Stryker was here!"';

interface Position {
  readonly line: number;
  readonly column: number;
}

interface Mutant {
  readonly mutatorName: string;
  readonly replacement: string;
  readonly status: string;
  readonly location: { readonly start: Position; readonly end: Position };
}

function mutant(status: string, mutatorName: string, replacement: string, start: number, end = start): Mutant {
  return { mutatorName, replacement, status, location: { start: { line: start, column: 5 }, end: { line: end, column: 12 } } };
}

/** A source of `count` distinct lines, with `lines` set at their 1-based line numbers. */
function source(count: number, lines: Readonly<Record<number, string>>, eol = "\n"): string {
  return Array.from({ length: count }, (_, i) => lines[i + 1] ?? `const line${String(i + 1)} = ${String(i + 1)};`).join(eol);
}

function report(file: string, mutants: readonly Mutant[], text?: string) {
  const entry = text === undefined ? { language: "typescript", mutants } : { language: "typescript", source: text, mutants };
  return { schemaVersion: "1", thresholds: { high: 80, low: 60 }, files: { [file]: entry } };
}

function found(problems: readonly { code: string; message: string; path?: string; line?: number }[]) {
  return problems.map((p) => ({ code: p.code, message: p.message, path: p.path, line: p.line }));
}

function rounded(score: number): number {
  return Math.round(score * 100) / 100;
}

function yamlEntry(fields: readonly string[]): string {
  return ["format: 1", "mutants:", ...fields.map((field, index) => `${index === 0 ? "  - " : "    "}${field}`), ""].join("\n");
}

const COMPLETE = ["file: src/a.ts", "text: 'const x = a ?? \"\";'", "mutator: StringLiteral", `replacement: '${STRYKER_TEXT}'`, `reason: ${REASON}`];

describe("REQ-049/S-7 an equivalent mutant is keyed by the text of its line", () => {
  it("REQ-049/S-7/AC-1 an entry with its text is valid with or without a line", () => {
    const withoutLine = readEquivalents(yamlEntry(COMPLETE));
    expect(withoutLine.problems).toEqual([]);
    expect(withoutLine.entries).toHaveLength(1);
    const entry = withoutLine.entries[0];
    expect(entry?.file).toBe("src/a.ts");
    expect(entry?.text).toBe('const x = a ?? "";');
    expect(entry?.mutator).toBe("StringLiteral");
    expect(entry?.replacement).toBe(STRYKER_TEXT);
    expect(entry?.reason).toBe(REASON);
    expect(entry?.line).toBeUndefined();

    const withLine = readEquivalents(yamlEntry([...COMPLETE, "line: 12"]));
    expect(withLine.problems).toEqual([]);
    expect(withLine.entries).toHaveLength(1);
    expect(withLine.entries[0]?.line).toBe(12);
    expect(withLine.entries[0]?.text).toBe('const x = a ?? "";');
  });

  it("REQ-049/S-7/AC-1 an entry without a text, with an empty text or with a line that is not an integer is invalid", () => {
    const oldShape = readEquivalents(yamlEntry(["file: src/a.ts", "line: 12", "mutator: StringLiteral", `replacement: '${STRYKER_TEXT}'`, `reason: ${REASON}`]));
    expect(oldShape.entries).toEqual([]);
    expect(oldShape.problems.map((p) => ({ code: p.code, message: p.message }))).toEqual([{ code: "EQUIVALENT_INVALID", message: NEEDS }]);

    const emptyText = readEquivalents(yamlEntry(["file: src/a.ts", 'text: ""', "mutator: StringLiteral", `replacement: '${STRYKER_TEXT}'`, `reason: ${REASON}`]));
    expect(emptyText.entries).toEqual([]);
    expect(emptyText.problems.map((p) => p.code)).toEqual(["EQUIVALENT_INVALID"]);

    const fractionalLine = readEquivalents(yamlEntry([...COMPLETE, "line: 1.5"]));
    expect(fractionalLine.entries).toEqual([]);
    expect(fractionalLine.problems.map((p) => p.code)).toEqual(["EQUIVALENT_INVALID"]);
  });

  const A = "src/a.ts";
  const MOVED = [mutant("Survived", "StringLiteral", STRYKER_TEXT, 40), mutant("Killed", "BooleanLiteral", "false", 1)];
  const A_SOURCE = source(50, { 40: '  const x = a ?? "";' });
  const X_ENTRY = { file: A, line: 10, text: 'const x = a ?? "";', mutator: "StringLiteral", replacement: STRYKER_TEXT, reason: REASON };
  const Y_ENTRY = { file: A, text: 'const y = a ?? "";', mutator: "StringLiteral", replacement: STRYKER_TEXT, reason: REASON };

  it("REQ-049/S-7/AC-2 a mutant that moved to another line is still matched by the text of its line", () => {
    const result = scoreMutants(report(A, MOVED, A_SOURCE), [X_ENTRY, Y_ENTRY]);
    expect(result.equivalents).toBe(1);
    expect(result.score).toBe(100);
    expect(found(result.problems)).toEqual([
      { code: "EQUIVALENT_STALE", message: 'no surviving mutant matches StringLiteral on "const y = a ?? "";"', path: A, line: 1 },
    ]);
  });

  it("REQ-049/S-7/AC-2 a file without source matches nothing and both entries are stale", () => {
    const result = scoreMutants(report(A, MOVED), [X_ENTRY, Y_ENTRY]);
    expect(result.equivalents).toBe(0);
    expect(result.score).toBe(50);
    expect(found(result.problems)).toEqual([
      { code: "EQUIVALENT_STALE", message: 'no surviving mutant matches StringLiteral on "const x = a ?? "";"', path: A, line: 10 },
      { code: "EQUIVALENT_STALE", message: 'no surviving mutant matches StringLiteral on "const y = a ?? "";"', path: A, line: 1 },
    ]);
  });

  const B = "src/b.ts";
  const B_SOURCE = ["function f(a: boolean, b: boolean) {", "    if (a &&", "        b) {", "        return 1;", "    }", "    return 2;", "}", ""].join("\r\n");
  const B_MUTANTS = [
    mutant("Survived", "ConditionalExpression", "true", 2, 3),
    mutant("NoCoverage", "ConditionalExpression", "true", 4),
    mutant("Killed", "ConditionalExpression", "true", 6),
  ];

  function bEntry(text: string) {
    return { file: B, text, mutator: "ConditionalExpression", replacement: "true", reason: REASON };
  }

  it("REQ-049/S-7/AC-3 the trimmed start line of a surviving or uncovered mutant matches, a killed mutant's does not", () => {
    const result = scoreMutants(report(B, B_MUTANTS, B_SOURCE), [bEntry("if (a &&"), bEntry("return 1;"), bEntry("return 2;")]);
    expect(result.equivalents).toBe(2);
    expect(found(result.problems)).toEqual([
      { code: "EQUIVALENT_STALE", message: 'no surviving mutant matches ConditionalExpression on "return 2;"', path: B, line: 1 },
    ]);
  });

  it("REQ-049/S-7/AC-3 the text of the line where a mutant ends does not match it", () => {
    const result = scoreMutants(report(B, B_MUTANTS, B_SOURCE), [bEntry("b) {")]);
    expect(result.equivalents).toBe(0);
    expect(found(result.problems)).toEqual([
      { code: "EQUIVALENT_STALE", message: 'no surviving mutant matches ConditionalExpression on "b) {"', path: B, line: 1 },
    ]);
  });

  const C = "src/c.ts";
  const CATCH = "} catch {";
  const C_SOURCE = source(25, { 10: `  ${CATCH}`, 20: `  ${CATCH}` });
  const KILLED = mutant("Killed", "BooleanLiteral", "false", 1);
  const TWINS = [mutant("Survived", "BlockStatement", "{}", 10), mutant("Survived", "BlockStatement", "{}", 20), KILLED];

  function cEntry(line?: number) {
    const entry = { file: C, text: CATCH, mutator: "BlockStatement", replacement: "{}", reason: REASON };
    return line === undefined ? entry : { ...entry, line };
  }

  it("REQ-049/S-7/AC-4 an entry of a repeated line exempts only the mutant that starts at its line", () => {
    const atTwenty = scoreMutants(report(C, TWINS, C_SOURCE), [cEntry(20)]);
    expect(atTwenty.equivalents, "(a)").toBe(1);
    expect(rounded(atTwenty.score), "(a)").toBe(50);
    expect(atTwenty.problems, "(a)").toEqual([]);

    const atTwentyOne = scoreMutants(report(C, TWINS, C_SOURCE), [cEntry(21)]);
    expect(atTwentyOne.equivalents, "(b)").toBe(0);
    expect(rounded(atTwentyOne.score), "(b)").toBe(33.33);
    expect(atTwentyOne.problems.map((p) => p.code), "(b)").toEqual(["EQUIVALENT_STALE"]);

    const noLine = scoreMutants(report(C, TWINS, C_SOURCE), [cEntry()]);
    expect(noLine.equivalents, "(c)").toBe(0);
    expect(rounded(noLine.score), "(c)").toBe(33.33);
    expect(noLine.problems.map((p) => p.code), "(c)").toEqual(["EQUIVALENT_AMBIGUOUS"]);
    expect(noLine.problems[0]?.message, "(c)").toContain("appears 2 times");
    expect(noLine.problems[0]?.path, "(c)").toBe(C);
    expect(noLine.problems[0]?.line, "(c)").toBe(1);

    const both = scoreMutants(report(C, TWINS, C_SOURCE), [cEntry(10), cEntry(20)]);
    expect(both.equivalents, "(d)").toBe(2);
    expect(both.score, "(d)").toBe(100);
    expect(both.problems, "(d)").toEqual([]);

    const ownKilled = scoreMutants(report(C, [mutant("Survived", "BlockStatement", "{}", 20), KILLED], C_SOURCE), [cEntry(10)]);
    expect(ownKilled.equivalents, "(e)").toBe(0);
    expect(rounded(ownKilled.score), "(e)").toBe(50);
    expect(ownKilled.problems.map((p) => p.code), "(e)").toEqual(["EQUIVALENT_STALE"]);
  });

  it("REQ-049/S-7/AC-4 one entry exempts one mutant: a second survivor of the same line needs a second entry", () => {
    const line = '  const [a = "", b = ""] = args;';
    const twins = [mutant("Survived", "StringLiteral", STRYKER_TEXT, 5), mutant("Survived", "StringLiteral", STRYKER_TEXT, 5), KILLED];
    const entry = { file: C, text: line.trim(), mutator: "StringLiteral", replacement: STRYKER_TEXT, reason: REASON };

    const one = scoreMutants(report(C, twins, source(8, { 5: line })), [entry]);
    expect(one.equivalents).toBe(1);
    expect(rounded(one.score)).toBe(50);
    expect(one.problems).toEqual([]);

    const three = scoreMutants(report(C, twins, source(8, { 5: line })), [entry, entry, entry]);
    expect(three.equivalents).toBe(2);
    expect(three.score).toBe(100);
    expect(found(three.problems)).toEqual([
      { code: "EQUIVALENT_STALE", message: `no surviving mutant matches StringLiteral on "${line.trim()}"`, path: C, line: 1 },
    ]);
  });
});
