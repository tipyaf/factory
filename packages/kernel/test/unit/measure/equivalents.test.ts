import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { EQUIVALENT_FILE, readEquivalents } from "../../../src/measure/mutation.ts";

const ROOT = fileURLToPath(new URL("../../../../../", import.meta.url));

function read(file: string): string {
  return readFileSync(join(ROOT, file), "utf8");
}

function indexOf(line: number | undefined): number {
  return (line ?? 0) - 1;
}

const DISPUTE = "packages/kernel/src/story/dispute.ts";
const RUN = "packages/kernel/src/gate/run.ts";
const VERDICT = "packages/kernel/src/gate/verdict.ts";
const OVERRIDE = "packages/kernel/src/gate/override.ts";
const CONFIG = "packages/kernel/src/story/config.ts";
const STORY_RUN = "packages/kernel/src/story/run.ts";
const REVIEW = "packages/kernel/src/story/review.ts";
const SCOPE = "packages/kernel/src/story/scope.ts";
const REACH = "packages/kernel/src/story/reach.ts";
const COVERAGE = "packages/kernel/src/check/coverage.ts";
const PLAYBOOK = "packages/kernel/src/spec/playbook.ts";
const PROJECT = "packages/kernel/src/spec/project.ts";
const SANDBOX = "packages/kernel/src/story/sandbox.ts";
const WORKTREE_GIT = "packages/kernel/src/story/worktree-git.ts";

const STRYKER_TEXT = '"Stryker was here!"';
const STRYKER_LIST = '["Stryker was here"]';
const RUN_GUARD = "!read.ok || projectText === undefined || componentId === undefined";
const REVIEW_GUARD = 'problems.length > 0 || !isText(raw["title"]) || severity === undefined || !isMap(proof)';
const OBJECT_GUARD = 'typeof raw === "object" && raw !== null';

/** file, line, mutator, replacement, expression the line holds; a twin survivor repeats its row (REQ-049/S-7) */
type Expected = readonly [string, number, string, string, string];

const EXPECTED: readonly Expected[] = [
  [DISPUTE, 272, "StringLiteral", STRYKER_TEXT, 'input.sources[first.file] ?? ""'],
  [DISPUTE, 220, "StringLiteral", STRYKER_TEXT, 'input.sources[first.file] ?? ""'],
  [RUN, 69, "LogicalOperator", "(!read.ok || projectText === undefined) && componentId === undefined", RUN_GUARD],
  [RUN, 69, "LogicalOperator", "!read.ok && projectText === undefined", RUN_GUARD],
  [RUN, 69, "ConditionalExpression", "false", RUN_GUARD],
  [RUN, 69, "ConditionalExpression", "false", RUN_GUARD],
  [RUN, 69, "ConditionalExpression", "false", RUN_GUARD],
  [RUN, 77, "OptionalChaining", "summary.criteria", "summary?.criteria"],
  [RUN, 77, "ArrayDeclaration", STRYKER_LIST, "?? []"],
  [RUN, 112, "StringLiteral", STRYKER_TEXT, 'recorded(item, "")'],
  [RUN, 121, "ArrayDeclaration", STRYKER_LIST, "const anchors: string[] = []"],
  [RUN, 146, "StringLiteral", STRYKER_TEXT, 'storyPath))) ?? ""'],
  [RUN, 147, "StringLiteral", "``", "fileName: `${story}.md`"],
  [RUN, 153, "ArrayDeclaration", STRYKER_LIST, "summary?.dependsOn.map((cited) => cited.id) ?? []"],
  [RUN, 154, "ArrayDeclaration", STRYKER_LIST, "summary?.rules.map((cited) => cited.id) ?? []"],
  [VERDICT, 30, "BlockStatement", "{}", "} catch {"],
  [VERDICT, 41, "ConditionalExpression", "true", OBJECT_GUARD],
  [VERDICT, 57, "ConditionalExpression", "true", OBJECT_GUARD],
  [VERDICT, 65, "StringLiteral", STRYKER_TEXT, 'const [request = "", story] = target.split("/")'],
  [OVERRIDE, 21, "StringLiteral", STRYKER_TEXT, 'const [a, aValue = "", b, bValue = ""] = args'],
  [OVERRIDE, 21, "StringLiteral", STRYKER_TEXT, 'const [a, aValue = "", b, bValue = ""] = args'],
  [CONFIG, 58, "ArrayDeclaration", STRYKER_LIST, 'Array.isArray(project["repositories"])'],
  [CONFIG, 100, "BlockStatement", "{}", "} catch {"],
  [CONFIG, 124, "ConditionalExpression", "true", 'typeof value === "string" && (EFFORTS as readonly string[]).includes(value)'],
  [CONFIG, 152, "ConditionalExpression", "true", 'typeof value === "number" && Number.isFinite(value)'],
  [STORY_RUN, 9, "EqualityOperator", "green <= red", "green < red"],
  [STORY_RUN, 20, "ArrayDeclaration", STRYKER_LIST, "(defect.problems ?? [])"],
  [STORY_RUN, 28, "ArrayDeclaration", STRYKER_LIST, "answers: readonly AnswerRecord[] = []"],
  [STORY_RUN, 34, "ConditionalExpression", "true", "id !== undefined"],
  [REVIEW, 68, "ConditionalExpression", "false", REVIEW_GUARD],
  [REVIEW, 68, "ConditionalExpression", "false", REVIEW_GUARD],
  [REVIEW, 68, "ConditionalExpression", "false", REVIEW_GUARD],
  [REVIEW, 68, "ConditionalExpression", "false", REVIEW_GUARD],
  [REVIEW, 68, "LogicalOperator", '(problems.length > 0 || !isText(raw["title"])) && severity === undefined', REVIEW_GUARD],
  [
    REVIEW,
    68,
    "LogicalOperator",
    '(problems.length > 0 || !isText(raw["title"]) || severity === undefined) && !isMap(proof)',
    REVIEW_GUARD,
  ],
  [REVIEW, 68, "LogicalOperator", 'problems.length > 0 && !isText(raw["title"])', REVIEW_GUARD],
  [REVIEW, 86, "BlockStatement", "{}", "} catch {"],
  [REVIEW, 104, "ArrayDeclaration", STRYKER_LIST, "const findings: Finding[] = []"],
  [REVIEW, 108, "ConditionalExpression", "true", "checked.finding !== undefined"],
  [REVIEW, 201, "ConditionalExpression", "true", "item.criterion !== undefined"],
  [REVIEW, 226, "ArrayDeclaration", STRYKER_LIST, "(review.findings ?? [])"],
  [SCOPE, 16, "ConditionalExpression", "false", "path === glob"],
  [SCOPE, 22, "ConditionalExpression", "false", "if (path === glob)"],
  [SCOPE, 24, "EqualityOperator", "index <= glob.length", "index < glob.length"],
  [REACH, 24, "Regex", "/^(.+?)\\((\\d+),\\d+\\): error TS\\d/", "error TS\\d+/"],
  [REACH, 44, "StringLiteral", STRYKER_TEXT, 'compiler[1] ?? ""'],
  [REACH, 44, "StringLiteral", STRYKER_TEXT, 'compiler[1] ?? ""'],
  [REACH, 49, "StringLiteral", STRYKER_TEXT, 'message[1] ?? ""'],
  [REACH, 52, "StringLiteral", STRYKER_TEXT, 'lines[index + 1] ?? ""'],
  [REACH, 53, "MethodExpression", "text", 'text.trim() !== ""'],
  [REACH, 55, "StringLiteral", STRYKER_TEXT, 'fileLine[1] ?? ""'],
  [REACH, 55, "StringLiteral", STRYKER_TEXT, 'fileLine[1] ?? ""'],
  [COVERAGE, 27, "EqualityOperator", "i <= source.length", "while (i < source.length)"],
  [COVERAGE, 48, "EqualityOperator", "i <= source.length", "while (i < source.length)"],
  [COVERAGE, 194, "MethodExpression", "title", "title.slice(0, interpolation)"],
  [PLAYBOOK, 32, "ConditionalExpression", "true", 'typeof value === "string" && values.includes(value)'],
  [PROJECT, 15, "ObjectLiteral", "{}", "{ lineCounter }"],
  [PROJECT, 19, "OptionalChaining", "error.linePos[0]", "error.linePos?.[0]"],
  [PROJECT, 21, "BooleanLiteral", "false", 'get("components", true)'],
  [PROJECT, 45, "ConditionalExpression", "true", 'typeof level === "string"'],
  [PROJECT, 52, "BooleanLiteral", "false", 'get("components", true)'],
  [SANDBOX, 125, "Regex", "/(.)\\/$/", "replace(/(.)\\/+$/"],
  [SANDBOX, 128, "Regex", "/(.)\\/$/", "replace(/(.)\\/+$/"],
  [SANDBOX, 138, "ConditionalExpression", "false", 'store === ""'],
  [SANDBOX, 138, "StringLiteral", STRYKER_TEXT, 'store === ""'],
  [SANDBOX, 287, "EqualityOperator", "index <= path.length", "index < path.length"],
  [WORKTREE_GIT, 21, "ConditionalExpression", "false", "base === undefined || name === undefined"],
  [WORKTREE_GIT, 21, "ConditionalExpression", "false", "base === undefined || name === undefined"],
  [WORKTREE_GIT, 21, "LogicalOperator", "base === undefined && name === undefined", "base === undefined || name === undefined"],
];

function keyOf(file: string, line: number | undefined, mutator: string, replacement: string): string {
  return `${file}:${String(line)}:${mutator}:${replacement}`;
}

function rowKey([file, line, mutator, replacement]: Expected): string {
  return keyOf(file, line, mutator, replacement);
}

function expressionOf(file: string, line: number | undefined, mutator: string, replacement: string): string | undefined {
  return EXPECTED.find((row) => rowKey(row) === keyOf(file, line, mutator, replacement))?.[4];
}

describe("recorded equivalent mutants", () => {
  it("REQ-017/S-4/AC-1 the file is valid and holds the dispute.ts entry", () => {
    const { entries, problems } = readEquivalents(read(EQUIVALENT_FILE));
    expect(problems).toEqual([]);
    const entry = entries.find((item) => item.file === DISPUTE && item.line === 272);
    expect(entry?.mutator).toBe("StringLiteral");
    expect(entry?.replacement).toBe('"Stryker was here!"');
    expect(entry?.reason.trim().length).toBeGreaterThanOrEqual(10);
  });

  it("REQ-017/S-4/AC-2 each entry names a line holding its mutated expression", () => {
    const { entries } = readEquivalents(read(EQUIVALENT_FILE));
    expect(entries.length).toBeGreaterThan(0);
    for (const entry of entries) {
      const where = `${entry.file}:${String(entry.line)} ${entry.mutator} ${entry.replacement}`;
      const expression = expressionOf(entry.file, entry.line, entry.mutator, entry.replacement);
      expect(expression, where).toBeDefined();
      expect(Number.isInteger(entry.line), where).toBe(true);
      const line = read(entry.file).split("\n")[indexOf(entry.line)];
      expect(line, where).toContain(expression);
    }
  });

  it("REQ-019/S-6/AC-1 the file is valid and holds the 60 entries and the 9 copies of twin survivors", () => {
    const { entries, problems } = readEquivalents(read(EQUIVALENT_FILE));
    expect(problems).toEqual([]);
    expect(EXPECTED).toHaveLength(69);
    const recorded = entries.map((entry) => keyOf(entry.file, entry.line, entry.mutator, entry.replacement));
    const expected = EXPECTED.map((row) => rowKey(row));
    expect([...recorded].sort()).toEqual([...expected].sort());
    for (const entry of entries) {
      expect(entry.reason.trim().length, keyOf(entry.file, entry.line, entry.mutator, entry.replacement)).toBeGreaterThanOrEqual(10);
    }
  });

  it("REQ-019/S-6/AC-2 each listed entry names the line of its expression", () => {
    for (const [file, line, mutator, replacement, expression] of EXPECTED) {
      const text = read(file).split("\n")[line - 1];
      expect(text, keyOf(file, line, mutator, replacement)).toContain(expression);
    }
  });

  it("REQ-024/S-3/AC-1 the file holds the 69 entries, and none for gate/run.ts line 102", () => {
    const { entries, problems } = readEquivalents(read(EQUIVALENT_FILE));
    expect(problems).toEqual([]);
    expect(entries).toHaveLength(69);
    const stale = entries.filter((entry) => entry.file === RUN && entry.line === 102 && entry.mutator === "ArrayDeclaration");
    expect(stale).toEqual([]);
    expect(entries.some((entry) => entry.file === RUN && entry.line === 121 && entry.mutator === "ArrayDeclaration")).toBe(true);
    expect(entries.some((entry) => entry.file === DISPUTE && entry.line === 272 && entry.mutator === "StringLiteral")).toBe(true);
  });
});
