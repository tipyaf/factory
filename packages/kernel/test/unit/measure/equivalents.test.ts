import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { EQUIVALENT_FILE, readEquivalents } from "../../../src/measure/mutation.ts";

const ROOT = fileURLToPath(new URL("../../../../../", import.meta.url));

function read(file: string): string {
  return readFileSync(join(ROOT, file), "utf8");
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

/** file, mutator, replacement, expression the line holds, in the order of the file; a twin survivor repeats its row (REQ-049/S-7) */
type Expected = readonly [string, string, string, string];

const EXPECTED: readonly Expected[] = [
  [DISPUTE, "StringLiteral", STRYKER_TEXT, 'input.sources[file] ?? ""'],
  [RUN, "LogicalOperator", "(!read.ok || projectText === undefined) && componentId === undefined", RUN_GUARD],
  [RUN, "LogicalOperator", "!read.ok && projectText === undefined", RUN_GUARD],
  [RUN, "ConditionalExpression", "false", RUN_GUARD],
  [RUN, "ConditionalExpression", "false", RUN_GUARD],
  [RUN, "ConditionalExpression", "false", RUN_GUARD],
  [RUN, "OptionalChaining", "summary.criteria", "summary?.criteria"],
  [RUN, "ArrayDeclaration", STRYKER_LIST, "?? []"],
  [RUN, "StringLiteral", STRYKER_TEXT, 'recorded(item, "")'],
  [RUN, "ArrayDeclaration", STRYKER_LIST, "const anchors: string[] = []"],
  [RUN, "StringLiteral", STRYKER_TEXT, 'storyPath))) ?? ""'],
  [RUN, "StringLiteral", "``", "fileName: `${story}.md`"],
  [RUN, "ArrayDeclaration", STRYKER_LIST, "summary?.dependsOn.map((cited) => cited.id) ?? []"],
  [RUN, "ArrayDeclaration", STRYKER_LIST, "summary?.rules.map((cited) => cited.id) ?? []"],
  [VERDICT, "BlockStatement", "{}", "} catch {"],
  [VERDICT, "ConditionalExpression", "true", OBJECT_GUARD],
  [VERDICT, "ConditionalExpression", "true", OBJECT_GUARD],
  [VERDICT, "StringLiteral", STRYKER_TEXT, 'const [request = "", story] = target.split("/")'],
  [OVERRIDE, "StringLiteral", STRYKER_TEXT, 'const [a, aValue = "", b, bValue = ""] = args'],
  [OVERRIDE, "StringLiteral", STRYKER_TEXT, 'const [a, aValue = "", b, bValue = ""] = args'],
  [CONFIG, "ArrayDeclaration", STRYKER_LIST, 'Array.isArray(project["repositories"])'],
  [CONFIG, "BlockStatement", "{}", "} catch {"],
  [CONFIG, "ConditionalExpression", "true", 'typeof value === "string" && (EFFORTS as readonly string[]).includes(value)'],
  [CONFIG, "ConditionalExpression", "true", 'typeof value === "number" && Number.isFinite(value)'],
  [STORY_RUN, "EqualityOperator", "green <= red", "green < red"],
  [STORY_RUN, "ArrayDeclaration", STRYKER_LIST, "(defect.problems ?? [])"],
  [STORY_RUN, "ArrayDeclaration", STRYKER_LIST, "answers: readonly AnswerRecord[] = []"],
  [STORY_RUN, "ConditionalExpression", "true", "id !== undefined"],
  [REVIEW, "ConditionalExpression", "false", REVIEW_GUARD],
  [REVIEW, "ConditionalExpression", "false", REVIEW_GUARD],
  [REVIEW, "ConditionalExpression", "false", REVIEW_GUARD],
  [REVIEW, "ConditionalExpression", "false", REVIEW_GUARD],
  [REVIEW, "LogicalOperator", '(problems.length > 0 || !isText(raw["title"])) && severity === undefined', REVIEW_GUARD],
  [
    REVIEW,
    "LogicalOperator",
    '(problems.length > 0 || !isText(raw["title"]) || severity === undefined) && !isMap(proof)',
    REVIEW_GUARD,
  ],
  [REVIEW, "LogicalOperator", 'problems.length > 0 && !isText(raw["title"])', REVIEW_GUARD],
  [REVIEW, "BlockStatement", "{}", "} catch {"],
  [REVIEW, "ArrayDeclaration", STRYKER_LIST, "const findings: Finding[] = []"],
  [REVIEW, "ConditionalExpression", "true", "checked.finding !== undefined"],
  [REVIEW, "ConditionalExpression", "true", "item.criterion !== undefined"],
  [REVIEW, "ArrayDeclaration", STRYKER_LIST, "(review.findings ?? [])"],
  [SCOPE, "ConditionalExpression", "false", "path === glob"],
  [SCOPE, "ConditionalExpression", "false", "if (path === glob)"],
  [SCOPE, "EqualityOperator", "index <= glob.length", "index < glob.length"],
  [REACH, "Regex", "/^(.+?)\\((\\d+),\\d+\\): error TS\\d/", "error TS\\d+/"],
  [REACH, "StringLiteral", STRYKER_TEXT, 'compiler[1] ?? ""'],
  [REACH, "StringLiteral", STRYKER_TEXT, 'compiler[1] ?? ""'],
  [REACH, "StringLiteral", STRYKER_TEXT, 'message[1] ?? ""'],
  [REACH, "StringLiteral", STRYKER_TEXT, 'lines[index + 1] ?? ""'],
  [REACH, "MethodExpression", "text", 'text.trim() !== ""'],
  [REACH, "StringLiteral", STRYKER_TEXT, 'fileLine[1] ?? ""'],
  [REACH, "StringLiteral", STRYKER_TEXT, 'fileLine[1] ?? ""'],
  [COVERAGE, "EqualityOperator", "i <= source.length", "while (i < source.length)"],
  [COVERAGE, "EqualityOperator", "i <= source.length", "while (i < source.length)"],
  [COVERAGE, "MethodExpression", "title", "title.slice(0, interpolation)"],
  [PLAYBOOK, "ConditionalExpression", "true", 'typeof value === "string" && values.includes(value)'],
  [PROJECT, "ObjectLiteral", "{}", "{ lineCounter }"],
  [PROJECT, "OptionalChaining", "error.linePos[0]", "error.linePos?.[0]"],
  [PROJECT, "BooleanLiteral", "false", 'get("components", true)'],
  [PROJECT, "ConditionalExpression", "true", 'typeof level === "string"'],
  [PROJECT, "BooleanLiteral", "false", 'get("components", true)'],
  [SANDBOX, "Regex", "/(.)\\/$/", "replace(/(.)\\/+$/"],
  [SANDBOX, "Regex", "/(.)\\/$/", "replace(/(.)\\/+$/"],
  [SANDBOX, "ConditionalExpression", "false", 'store === ""'],
  [SANDBOX, "StringLiteral", STRYKER_TEXT, 'store === ""'],
  [SANDBOX, "EqualityOperator", "index <= path.length", "index < path.length"],
  [WORKTREE_GIT, "ConditionalExpression", "false", "base === undefined || name === undefined"],
  [WORKTREE_GIT, "ConditionalExpression", "false", "base === undefined || name === undefined"],
  [WORKTREE_GIT, "LogicalOperator", "base === undefined && name === undefined", "base === undefined || name === undefined"],
];

function keyOf(file: string, mutator: string, replacement: string): string {
  return `${file}:${mutator}:${replacement}`;
}

describe("recorded equivalent mutants", () => {
  it("REQ-017/S-4/AC-1 the file is valid and holds the dispute.ts entry", () => {
    const { entries, problems } = readEquivalents(read(EQUIVALENT_FILE));
    expect(problems).toEqual([]);
    const entry = entries.find((item) => item.file === DISPUTE && item.text.includes('input.sources[file] ?? ""'));
    expect(entry?.mutator).toBe("StringLiteral");
    expect(entry?.replacement).toBe('"Stryker was here!"');
    expect(entry?.reason.trim().length).toBeGreaterThanOrEqual(10);
  });

  it("REQ-017/S-4/AC-2 each entry names a line holding its mutated expression", () => {
    const { entries } = readEquivalents(read(EQUIVALENT_FILE));
    expect(entries.length).toBeGreaterThan(0);
    entries.forEach((entry, index) => {
      const where = `${keyOf(entry.file, entry.mutator, entry.replacement)} "${entry.text}"`;
      const held = read(entry.file).split("\n").find((line) => line.trim() === entry.text);
      expect(held, where).toBeDefined();
      expect(held, where).toContain(EXPECTED[index]?.[3]);
    });
  });

  it("REQ-019/S-6/AC-1 the file is valid and holds the 59 entries and the 9 copies of twin survivors", () => {
    const { entries, problems } = readEquivalents(read(EQUIVALENT_FILE));
    expect(problems).toEqual([]);
    expect(EXPECTED).toHaveLength(68);
    const recorded = entries.map((entry) => keyOf(entry.file, entry.mutator, entry.replacement));
    expect(recorded).toEqual(EXPECTED.map(([file, mutator, replacement]) => keyOf(file, mutator, replacement)));
    for (const entry of entries) {
      expect(entry.reason.trim().length, keyOf(entry.file, entry.mutator, entry.replacement)).toBeGreaterThanOrEqual(10);
    }
  });

  it("REQ-019/S-6/AC-2 each listed entry names the line of its expression", () => {
    const { entries } = readEquivalents(read(EQUIVALENT_FILE));
    EXPECTED.forEach(([file, mutator, replacement, expression], index) => {
      expect(entries[index]?.text, keyOf(file, mutator, replacement)).toContain(expression);
    });
  });

  it("REQ-024/S-3/AC-1 the file holds the 68 entries, and none for the items of a checklist in gate/run.ts", () => {
    const { entries, problems } = readEquivalents(read(EQUIVALENT_FILE));
    expect(problems).toEqual([]);
    expect(entries).toHaveLength(68);
    const arrays = entries.filter((entry) => entry.file === RUN && entry.mutator === "ArrayDeclaration").map((entry) => entry.text);
    expect(arrays.filter((text) => text.includes("checklist?.items"))).toEqual([]);
    expect(arrays.some((text) => text.includes("const anchors: string[] = []"))).toBe(true);
    expect(entries.some((entry) => entry.file === DISPUTE && entry.mutator === "StringLiteral")).toBe(true);
  });
});
