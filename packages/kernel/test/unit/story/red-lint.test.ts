import { describe, expect, it } from "vitest";
import { parseEslintReport, redLintProblems, relativeImports, type LintMessage } from "../../../src/story/red.ts";

const TEST_DIR = "packages/kernel/test";
const FILE = "packages/kernel/test/unit/math.test.ts";

function message(text: string, file = FILE): LintMessage {
  return { file, line: 3, rule: "@typescript-eslint/rule", message: text, severity: "error" };
}

describe("red gate lint on the story's test files", () => {
  it("REQ-017/S-1/AC-1 reports each message on a test file with its place, rule and text", () => {
    const problems = redLintProblems([message("'x' is assigned a value but never used."), { ...message("Unsafe return of a value of type `any`."), line: 12 }], TEST_DIR, []);
    expect(problems.map((item) => [item.code, item.message, item.path, item.line])).toEqual([
      ["RED_LINT", `${FILE}:3 @typescript-eslint/rule: 'x' is assigned a value but never used.`, FILE, 1],
      ["RED_LINT", `${FILE}:12 @typescript-eslint/rule: Unsafe return of a value of type \`any\`.`, FILE, 1],
    ]);
  });

  it("REQ-017/S-1/AC-1 leaves out files outside the test folder and types the story has not written yet", () => {
    const unresolved = ["Unsafe assignment of an error typed value.", "Unsafe call of a type that could not be resolved.", "Unsafe member access [0] on a type that cannot be resolved."];
    const outside = [message("never used", "packages/kernel/src/a.ts"), message("never used", "packages/kernel/testing.ts"), message("never used", TEST_DIR)];
    expect(redLintProblems([...unresolved.map((text) => message(text)), ...outside], TEST_DIR, [])).toEqual([]);
  });

  it("another rule whose message quotes an unresolved type or `any` is reported (PR 292, R1-1)", () => {
    const quotes = ["Do not write 'error typed'.", "Title `any` is used twice."].map((text) => ({ ...message(text), rule: "vitest/valid-title" }));
    expect(redLintProblems(quotes, TEST_DIR, [FILE])).toHaveLength(2);
  });

  it("REQ-017/S-1/AC-2 leaves out `any` messages only in test files importing a file that does not exist yet", () => {
    const other = "packages/kernel/test/unit/other.test.ts";
    const anyMessages = [message("Unsafe return of a value of type `any`."), { ...message("Unsafe call."), rule: "@typescript-eslint/no-unsafe-call" }];
    expect(redLintProblems(anyMessages, TEST_DIR, [FILE])).toEqual([]);
    expect(redLintProblems([...anyMessages, message("'x' is never used.")], TEST_DIR, [other]).map((item) => item.message)).toEqual([
      `${FILE}:3 @typescript-eslint/rule: Unsafe return of a value of type \`any\`.`,
      `${FILE}:3 @typescript-eslint/no-unsafe-call: Unsafe call.`,
      `${FILE}:3 @typescript-eslint/rule: 'x' is never used.`,
    ]);
    expect(redLintProblems([message("'x' is never used.")], TEST_DIR, [FILE])).toHaveLength(1);
    const source = [
      'import { a } from "../../src/check/a.ts";',
      "import type { B } from './b.ts';",
      'export { c } from "../c.ts";',
      'import "./setup.ts";',
      'import { expect } from "vitest";',
      'const text = \'import { d } from "../../src/d.ts";\';',
      "",
    ].join("\n");
    expect(relativeImports(FILE, source)).toEqual([
      "packages/kernel/src/check/a.ts",
      "packages/kernel/test/unit/b.ts",
      "packages/kernel/test/c.ts",
      "packages/kernel/test/unit/setup.ts",
    ]);
  });

  it("REQ-017/S-1/AC-3 reads an ESLint JSON report, paths relative to the worktree", () => {
    const report = JSON.stringify([
      { filePath: `/w/${FILE}`, messages: [{ line: 18, ruleId: "no-unused-vars", message: "unused", severity: 2 }, {}, { line: 3, ruleId: "no-console", message: "console", severity: 1 }] },
      { filePath: "packages/kernel/test/b.test.ts" },
      { messages: [{ line: 1, ruleId: "r", message: "no file" }] },
    ]);
    expect(parseEslintReport(report, "/w")).toEqual([
      { file: FILE, line: 18, rule: "no-unused-vars", message: "unused", severity: "error" },
      { file: FILE, line: 0, rule: "eslint", message: "", severity: "error" },
      { file: FILE, line: 3, rule: "no-console", message: "console", severity: "warning" },
    ]);
    expect(parseEslintReport("", "/w")).toBeUndefined();
    expect(parseEslintReport('{"a":1}', "/w")).toBeUndefined();
  });
});
