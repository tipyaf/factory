import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";
import { repoRoot } from "../../support/temp-workspace.ts";

const RULE = "factory/no-conditional-test";
/** An existing test file, whose name the texts take: the rules with types need a file of the project. */
const TEST_FILE = "packages/kernel/test/unit/measure/mutation.test.ts";
const IMPORTS = 'import { describe, it, test } from "vitest";\n';

const REFUSED: Readonly<Record<string, string>> = {
  if: 'if (ready) it("a", () => {});',
  else: 'if (ready) { setUp(); } else { test("a", () => {}); }',
  "if around a describe, one finding for its tests": 'if (ready) { describe("a", () => { it("b", () => {}); }); }',
  "if around a describe alone": 'if (ready) describe("a", rows);',
  "two conditions, one finding": 'if (ready) { if (other) it("a", () => {}); }',
  "if around a table, one finding for its tests": 'if (ready) { describe.each`a\n${1}`("a", () => { it("b", () => {}); }); }',
  "if around a list of cases, one finding for its tests": 'if (ready) { describe.each(rows)("a %s", () => { it("b", () => {}); }); }',
  "if inside a describe": 'describe("a", () => { if (ready) { it("b", () => {}); } });',
  "if around a loop": 'if (ready) { for (const row of rows) { it(row, () => {}); } }',
  "? :": 'ready ? it("a", () => {}) : undefined;',
  "&&": 'ready && it("a", () => {});',
  "||": 'skipped || it("a", () => {});',
  "??": 'skipped ?? it("a", () => {});',
  case: 'switch (platform) { case "darwin": it("a", () => {}); }',
  default: 'switch (platform) { case "darwin": break; default: it("a", () => {}); }',
  "an earlier return": 'describe("a", () => { if (!ready) { return; } it("b", () => {}); });',
  "an earlier continue": 'for (const row of rows) { if (!ready) continue; it(row, () => {}); }',
  "an earlier break": 'for (const row of rows) { if (!ready) { break; } it(row, () => {}); }',
  "an earlier continue in a switch": 'for (const row of rows) { switch (row) { case "a": continue; } it(row, () => {}); }',
  "an earlier continue to an outer loop": 'all: for (const row of rows) { for (const other of rows) { if (other === row) continue all; } it(row, () => {}); }',
  "a method of the test function": 'if (ready) it.each(rows)("a %s", () => {});',
  "the test function as a value": 'const run = ready ? it : undefined;',
  "another local name": 'import { it as check } from "vitest";\nif (ready) check("a", () => {});',
  "node:test": 'import { suite } from "node:test";\nif (ready) suite("a", () => {});',
  "the default import of node:test": 'import check from "node:test";\nif (ready) check("a", () => {});',
  "the default import of node:test by its name": 'import { default as check } from "node:test";\nif (ready) check("a", () => {});',
  "an import of the whole module": 'import * as v from "vitest";\nif (ready) v.it("a", () => {});',
};

const ACCEPTED: Readonly<Record<string, string>> = {
  runIf: 'it.runIf(ready)("a", () => {}); describe.runIf(ready && other)("b", () => { it("c", () => {}); });',
  "for of": 'for (const row of rows) { it(row, () => {}); }',
  forEach: 'rows.forEach((row) => { it(row, () => {}); });',
  "a condition in the body of a test": 'it("a", () => { if (ready) { setUp(); return; } tearDown(); });',
  "a return in a function declared before": 'describe("a", () => { const value = () => { return 1; }; it("b", () => { value(); }); });',
  "a break and a continue that stay in an earlier statement":
    'for (const row of rows) { for (const other of rows) { if (other === row) continue; break; } switch (row) { case "a": break; } found: { break found; } it(row, () => {}); }',
  "a test function in the condition of an if": 'if (it.length > 0) setUp();',
  "a test function on the left of &&": 'it.length > 0 && setUp();',
  "a key and a property": 'if (ready) { setUp({ test: 1 }); setUp(row.test); }',
  "a local variable": 'const find = (test: string) => { if (ready) setUp(test); }; find("a");',
  "an import of another module": 'import { test as probe } from "./probe.ts";\nif (ready) probe("a", () => {});',
  "an import with require, and one of a member": 'import fs = require("node:fs");\nimport x = v.y;\nif (ready) { fs.it(); x(); }',
  "the mocks of node:test": 'import check from "node:test";\nif (ready) check.mock.reset();',
  "a member by a variable": 'import * as v from "vitest";\nconst find = (test: string) => { if (ready) v[test](); };',
  "another member of the whole module": 'import * as v from "vitest";\nif (ready) v.expect(1).toBe(1);',
  "the default import of another module": 'import probe from "./probe.ts";\nif (ready) probe("a", () => {});',
};

describe("REQ-020/S-1 a test under a condition", () => {
  const eslint = new ESLint({ cwd: repoRoot, ruleFilter: ({ ruleId }) => ruleId === RULE });

  async function messages(text: string, imports = IMPORTS) {
    const results = await eslint.lintText(imports + text, { filePath: TEST_FILE });
    return results.flatMap((result) => result.messages);
  }

  /** The rule of each finding in `text` with the repository's configuration; a text that does not parse gives `null`. */
  async function findings(text: string): Promise<(string | null)[]> {
    return (await messages(text)).map((message) => message.ruleId);
  }

  it("REQ-020/S-1/AC-5 a test that a condition can leave out is refused once, in every form", async () => {
    for (const [form, text] of Object.entries(REFUSED)) expect(await findings(text), form).toEqual([RULE]);
    expect(await findings('const run = ready ? it : it.skip;')).toEqual([RULE, RULE]);
    const global = await messages('if (ready) it("a", () => {});', "");
    expect(global.map((message) => message.ruleId), "a global").toEqual([RULE]);
    const [whole] = await messages('import * as v from "vitest";\nif (ready) v["it"]("a", () => {});');
    expect(whole?.message).toContain('`v["it"]` is under a condition');
    expect(whole?.message).toContain("declare it always. Only a host test may use `runIf`");
  });

  it("REQ-020/S-1/AC-5 runIf, a loop and a name that is no test function are accepted", async () => {
    for (const [form, text] of Object.entries(ACCEPTED)) expect(await findings(text), form).toEqual([]);
  });

  it("REQ-020/S-1/AC-5 the rule reads test files and their helpers, and no source file", async () => {
    const read = async (path: string): Promise<boolean> => {
      const config = (await eslint.calculateConfigForFile(path)) as { rules?: Record<string, unknown> };
      return config.rules?.[RULE] !== undefined;
    };
    for (const path of [TEST_FILE, "packages/core/test/a.test.ts", "packages/kernel/test/support/a.ts", "packages/kernel/test/integration/host/a.test.ts", "scripts/test/a.test.ts"]) {
      expect(await read(path), path).toBe(true);
    }
    expect(await read("packages/kernel/src/index.ts")).toBe(false);
  });
});
