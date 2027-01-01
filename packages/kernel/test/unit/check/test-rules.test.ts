import { describe, expect, it } from "vitest";
import { testLiterals } from "../../../../../scripts/test-literals.ts";
import * as rules from "../../../src/check/test-rules.ts";

/**
 * What a rule answers with the literals of the parser, as `scripts/check-tests.ts` asks it. Without them it must answer
 * the same on every source of this file that goes through here.
 */
function answer(rule: (literals?: readonly rules.Literal[]) => readonly number[], text: string, path = "a.test.ts"): readonly number[] {
  const parsed = rule(testLiterals(text, path));
  expect(rule(), text).toEqual(parsed);
  return parsed;
}
const disabledTestLines = (text: string, path?: string): readonly number[] => answer((literals) => rules.disabledTestLines(text, path, literals), text, path);
const runtimeSkipLines = (text: string): readonly number[] => answer((literals) => rules.runtimeSkipLines(text, literals), text);
const timeLimitLines = (text: string): readonly number[] => answer((literals) => rules.timeLimitLines(text, literals), text);

const source = (lines: readonly string[]): string => lines.join("\n");

describe("REQ-020/S-1 disabled tests outside string literals", () => {
  it("REQ-020/S-1/AC-1 text inside string literals is not a disabled test", () => {
    const text = source([
      'const a = "describe.skip(";',
      "const b = `it.only(${n})`;",
      "const c = 'xit(';",
    ]);
    expect(disabledTestLines(text)).toEqual([]);
  });

  it("REQ-020/S-1/AC-1 escaped quotes do not close a string literal", () => {
    const text = source([
      "const a = 'it\\'s xit(';",
      'const b = "\\"describe.only(\\"";',
    ]);
    expect(disabledTestLines(text)).toEqual([]);
  });

  it("REQ-020/S-1/AC-2 disabled tests outside string literals are still found", () => {
    const text = source([
      'const a = "say \\" it.skip(";',
      "const t = `first",
      "describe.only(",
      '${it.only("x")} end`;',
      'test.todo("later");',
    ]);
    expect(disabledTestLines(text)).toEqual([4, 5]);
    // A longer chain, an option of the call, or a call that follows a regex with one backtick.
    const forms = [
      'it.concurrent.skip("a", run);',
      'it.concurrent.skipIf(flaky)("a", run);',
      'test.sequential.only("a", run);',
      'it("a", { skip: true }, run);',
      'test("a", { todo: true });',
      'describe("a", { retry: 1, only: true }, run);',
      'it("a", { retry: 1, skip }, run);',
      'it("a", { skip: process.env.CI }, run);',
      'it("a", { "skip": true }, run);',
      'it.each(table)("a %s", { skip: true }, run);',
      'const re = /`/; it.skip("a", run);',
      'import * as v from "vitest";\nv.it("a", { skip: true }, run);',
      'const slow: TestAPI = test.extend({});\nslow("a", { skip: true }, run);',
    ];
    expect(forms.filter((form) => disabledTestLines(form).length !== 1)).toEqual([]);
    expect(disabledTestLines(source(["it", '  .skip("a", run);']))).toEqual([2]);
    expect(disabledTestLines(source(["test", "  .concurrent", '  .only("a", run);']))).toEqual([3]);
    expect(disabledTestLines(source(['it("a", {', "  skip: true,", "}, run);"]))).toEqual([2]);
    const running = [
      'it("a", { skip: false, todo: false }, run);',
      'it("a", () => run({ skip: true }));',
      'const options = { only: true };',
      'it("a", { retry: 1 }, run); // { skip: true }',
    ];
    expect(running.filter((form) => disabledTestLines(form).length !== 0)).toEqual([]);
    // A test that skips itself while it runs is told apart: check-tests knows the ones kept on purpose.
    const atRunTime = ['it("a", (ctx) => ctx.skip());', 'it("a", ({ skip }) => { skip("why"); });', 'it("a", (t) => t?.skip());',
      'it("a", (ctx) => ctx["skip"]());',
      "it(\"a\", (ctx) => ctx?.['skip']('why'));",
      'it("a", (ctx) => ctx[`skip`].call(ctx));',
      'it("a", (ctx) => ctx.skip.call(ctx));',
      'it("a", (ctx) => ctx.skip.apply(ctx, []));',
      'it("a", (ctx) => ctx.skip.bind(ctx)());',
    ];
    expect(atRunTime.filter((form) => runtimeSkipLines(form).length !== 1)).toEqual([]);
    const other = ['it.skip("a", run);', 'const s = "ctx.skip()"; // ctx.skip()', "const skip = 1; run(skip);", 'it("a", { skip: true }, run);',
      "const s = 'ctx[\"skip\"]()'; // ctx[\"skip\"]()",
      'const kinds = ["skip"].includes(kind);',
    ];
    expect(other.filter((form) => runtimeSkipLines(form).length !== 0)).toEqual([]);
  });

  it("REQ-020/S-1/AC-2 a string continued by a backslash spans the next line, with LF or CRLF endings", () => {
    const lines = ['const s = "a \\', 'it.skip( b";', 'fit("x", () => {});'];
    expect(disabledTestLines(source(lines))).toEqual([3]);
    expect(disabledTestLines(`${lines.join("\r\n")}\r\n`)).toEqual([3]);
  });

  it("REQ-020/S-1/AC-2 a line with two matches after an escaped backslash is reported once", () => {
    const text = source([
      'const c = "a\\\\"; it.only("x"); it.skip("y");',
      'describe.todo("z");',
    ]);
    expect(disabledTestLines(text)).toEqual([1, 2]);
  });

  it("REQ-020/S-1/AC-3 a quote in a comment or an unclosed string hides no line", () => {
    const quotes = ["// it's here", 'it.skip("a", () => {});', '/* a "quote */ test.only("b", () => {});'];
    expect(disabledTestLines(source(quotes))).toEqual([2, 3]);
    // The parser refuses a string that is not closed, and check-tests the file with it: only the rules alone read it.
    const unclosed = source([...quotes, "const s = 'open", 'describe.skip("c", () => {});']);
    expect(() => testLiterals(unclosed, "a.test.ts")).toThrow();
    expect(rules.disabledTestLines(unclosed)).toEqual([2, 3, 5]);
  });

  it("REQ-020/S-1/AC-3 a block comment over several lines opens no string literal", () => {
    const text = source([
      "/* it's",
      'still a comment */ xdescribe("a", () => {});',
      'const q = "it.only(";',
      'test.skip("b", () => {});',
    ]);
    expect(disabledTestLines(text)).toEqual([2, 4]);
  });
});

describe("a comment hides no test", () => {
  it("a comment, or the space it leaves, between two words of a disabled test or of a limit is as no comment", () => {
    for (const gap of ["/* why */", "/* why */ ", " // why, or \"not\"\n", "/* {\n */"]) {
      const disabled = [
        `it("a", {${gap}"skip": true }, run);`, `it("a", { retry: 1,${gap}'only': true }, run);`, `it("a", { "todo"${gap}: true }, run);`,
        `it("a", {${gap}skip: true }, run);`, `it("a",${gap}{ "skip":${gap}true }, run);`, `it${gap}.only("a", run);`, `it.${gap}only("a", run);`,
        `import { it as spec } from${gap}"vitest"; spec.only("a", run);`, `import {${gap}it as${gap}spec } from "vitest"; spec("a", { skip: true }, run);`,
        `import * as v from${gap}"vitest"; v.it("a", { skip: true }, run);`,
      ];
      expect(disabled.filter((form) => disabledTestLines(form).length !== 1), gap).toEqual([]);
      const skips = [`ctx[${gap}"skip"]();`, `ctx["skip"${gap}]();`, `ctx["skip"]${gap}();`, `ctx${gap}["skip"]();`, `ctx.${gap}skip();`, `ctx.skip${gap}();`];
      expect(skips.filter((form) => runtimeSkipLines(form).length !== 1), gap).toEqual([]);
      const limits = [
        `it("a", {${gap}"timeout": 5 }, run);`, `it("a", { "timeout"${gap}: 5 }, run);`, `vi.setConfig({${gap}"testTimeout": 5 });`,
        `vi.setConfig({ "hookTimeout"${gap}: 5 });`, `it("a", run,${gap}5);`, `import { it as spec } from${gap}"vitest"; spec("a", run, 5);`,
      ];
      expect(limits.filter((form) => timeLimitLines(form).length !== 1), gap).toEqual([]);
      const none = [`it("a", { "timeout":${gap}0 }, run);`, `it("a", {${gap}"skip":${gap}false }, run);`, `f(a,${gap}'"testTimeout": 5');`];
      expect(none.filter((form) => disabledTestLines(form).length + timeLimitLines(form).length !== 0), gap).toEqual([]);
    }
    // A key in a comment or in the text of a string is none, and does not hide the one after it.
    for (const key of ['"skip": true', '"timeout": 5']) {
      const texts = [`/* ${key} */ retry: 1`, `retry: 1 /* , ${key}, */`, `name: '{ ${key} }'`, `name: ', ${key}, '`];
      for (const text of texts) {
        expect([...disabledTestLines(`it("a", { ${text} }, run);`), ...timeLimitLines(`it("a", { ${text} }, run);`)], text).toEqual([]);
        expect([...disabledTestLines(`it("a", { ${text}\n, ${key} }, run);`), ...timeLimitLines(`it("a", { ${text}\n, ${key} }, run);`)], text).toHaveLength(1);
      }
    }
    // A limit is reported on its own line, not on the one of the comment before it.
    expect(timeLimitLines('it("a", run, // slow\n  500);')).toEqual([2]);
  });

  it("a `!` after a space or a comment is seen, and one on the next line opens another statement", () => {
    for (const gap of [" ", "/* why */"]) {
      expect(disabledTestLines(`it${gap}!.only("a", run);`), gap).toEqual([1]);
      expect(disabledTestLines(`it.concurrent${gap}!.skip("a", run);`), gap).toEqual([1]);
      for (const form of [`ctx.skip${gap}!();`, `ctx["skip"]${gap}!();`, `ctx${gap}!["skip"]();`]) expect(runtimeSkipLines(form), form).toEqual([1]);
    }
    expect(runtimeSkipLines("f(skip)\n!(a);\nconst b = skip\n!(c);")).toEqual([]);
  });

  it("several `!` in a row, or one after `.call` and the like, are seen as one is", () => {
    for (const bangs of ["!", "!!", "! !/* why */!"]) {
      const disabled = [
        `it${bangs}.only("a", run);`, `it.concurrent${bangs}.skip("a", run);`, `it.extend({})${bangs}.skip("a", run);`, `it${bangs}("a", { skip: true }, run);`,
        `it${bangs}?.("a", { skip: true }, run);`, `it.concurrent${bangs}("a", { todo: true }, run);`, `it("a", { skip: true }, run)${bangs}.x(1, {});`,
      ];
      expect(disabled.filter((form) => disabledTestLines(form).length !== 1), bangs).toEqual([]);
      const skips = [
        `ctx.skip${bangs}();`, `ctx["skip"]${bangs}();`, `ctx${bangs}["skip"]();`, `ctx${bangs}.skip();`, `ctx.skip${bangs}?.();`,
        ...["call", "apply", "bind"].flatMap((name) => [`ctx.skip.${name}${bangs}(ctx);`, `ctx["skip"]${bangs}.${name}${bangs}(ctx);`]),
      ];
      expect(skips.filter((form) => runtimeSkipLines(form).length !== 1), bangs).toEqual([]);
      expect(runtimeSkipLines(`it${bangs}.skip("a", run); it.concurrent${bangs}.skip("b", run);`), bangs).toEqual([]);
      expect(timeLimitLines(`it${bangs}("a", run, 5);`), bangs).toEqual([1]);
      expect(timeLimitLines(`beforeEach${bangs}(run, 5);`), bangs).toEqual([1]);
    }
    expect(disabledTestLines('it("a", run)\n!!("b", { skip: true });')).toEqual([]);
    expect(runtimeSkipLines("const b = skip\n!!(c);\nconst d = skip !== (e);")).toEqual([]);
  });

  it("a comment before the modifier chained after a platform block hides it from no one", () => {
    const block = 'describe.runIf(process.platform === "linux")';
    expect(disabledTestLines(`${block}\n  /* why */ .skip("a", run);`, HOST_PATH)).toEqual([2]);
    expect(disabledTestLines(`${block} /* why */ .skip("a", run);`, HOST_PATH)).toEqual([1]);
  });
});

const HOST_PATH = "packages/kernel/test/integration/host/x.test.ts";
const DARWIN_BLOCK = 'describe.runIf(process.platform === "darwin")("x", () => {});';

describe("REQ-045/S-1 a platform block in a host test passes the disabled-test check", () => {
  it("REQ-045/S-1/AC-4 a host test may run or skip a block on the darwin or linux platform", () => {
    expect(disabledTestLines(DARWIN_BLOCK, HOST_PATH)).toEqual([]);
    expect(disabledTestLines('it.skipIf(process.platform !== "linux")("x", () => {});', HOST_PATH)).toEqual([]);
  });

  it("REQ-045/S-1/AC-4 any other condition, platform or disabled test on the line stays refused in a host test", () => {
    expect(disabledTestLines(DARWIN_BLOCK, HOST_PATH)).toEqual([]);
    const refused = [
      'describe.runIf(process.env.CI)("x", () => {});',
      'describe.runIf(process.platform === "darwin" || flaky)("x", () => {});',
      'it.skip("x", () => {});',
      'it.runIf(process.platform === "aix")("x", () => {});',
      'describe.runIf(process.platform === "linux")("x", () => { it.skip("y", () => {}); });',
    ];
    for (const text of refused) expect(disabledTestLines(text, HOST_PATH), text).toEqual([1]);
  });

  it("REQ-045/S-1/AC-4 a platform block outside the host test folder, or with no path, stays refused", () => {
    expect(disabledTestLines(DARWIN_BLOCK, HOST_PATH)).toEqual([]);
    expect(disabledTestLines(DARWIN_BLOCK, "packages/kernel/test/unit/x.test.ts")).toEqual([1]);
    expect(disabledTestLines(DARWIN_BLOCK)).toEqual([1]);
  });

  it("REQ-045/S-1/AC-4 a platform block followed by a chained .only, .skip or .todo stays refused in a host test", () => {
    const refused = [
      'describe.runIf(process.platform === "darwin").only("x", () => { it("y", () => {}); });',
      'it.skipIf(process.platform !== "linux").skip("z", () => {});',
      'it.runIf(process.platform === "linux").todo("t");',
    ];
    for (const text of refused) expect(disabledTestLines(text, HOST_PATH), text).toEqual([1]);
    const nextLine = ['describe.runIf(process.platform === "linux")', '  .skip("w", () => { it("v", () => {}); });'].join("\n");
    expect(disabledTestLines(nextLine, HOST_PATH)).toEqual([2]);
  });
});

// ADR-0076: a run is stopped for a named cause, never for its duration.
describe("time limits written on a test or a hook", () => {
  it("reports the line of a limit, in each place a test or a hook takes one", () => {
    const cases = [
      'it("name", async () => {}, 60_000);',
      'test("name", run, LIMIT);',
      'describe("name", () => {}, 1000);',
      'it.each([["a", 1]])("name %s", (a, n) => {}, 5_000);',
      'it.runIf(process.platform === "darwin")("name", run, 9);',
      'it("name", { timeout: 120_000 }, async () => {});',
      'it("name", { retry: 1, timeout }, run);',
      "beforeEach(async () => {}, 30_000);",
      "afterAll(clean, 5);",
      "vi.setConfig({ testTimeout: 5000 });",
      "vi.setConfig({ hookTimeout: 5000 });",
      "vi.setConfig({ testTimeout });",
      "vi.setConfig({ retry: 1, hookTimeout });",
      "vi.setConfig({ hookTimeout, retry: 1 });",
      "vi.setConfig({ testTimeout, retry: 1 });",
      "vi.setConfig({ retry: 1, testTimeout });",
      "vi.setConfig({\n  testTimeout,\n  retry: 1,\n});",
      "vi.setConfig({\n  retry: 1,\n  hookTimeout,\n});",
      "vi.setConfig({\n  hookTimeout\n});",
      'it.each<[string, number]>([["a", 1]])("name %s", run, 5);',
      'it.each`a | b\n${1} | ${2}`("name $a", run, 5);',
      'it.runIf(flaky).each([1])("name", run, 5);',
      'it("name", { "timeout": 5 }, run);',
      'it("name", { ...SLOW }, run);',
      "onTestFinished(clean, 5);",
      "context.onTestFailed(clean, 5);",
      "aroundEach(wrap, 5);",
      "aroundAll(wrap, 5);",
      'vitest.it("name", run, 5);',
      'const slow = test.extend({});\nslow("name", run, 5);',
      'import { it as spec } from "vitest";\nspec("name", run, 5);',
      'const slow: TestAPI = test.extend({});\nslow("name", run, 5);',
      'export const slow: TestAPI<{ run: () => void; a: string }> = test.extend({});\nslow("name", run, 5);',
      'let other: number;\nconst slow = test.extend({});\nslow("name", run, 5);',
      'import * as v from "vitest";\nv.it("name", run, 5);',
      'import * as v from "vitest";\nv.beforeEach(clean, 5);',
      'import * as v from "vitest";\nconst slow = v.test.extend({});\nslow("name", run, 5);',
      'vi.setConfig({ "testTimeout": 5 });',
      "vi.setConfig({ retry: 1, 'hookTimeout': 5 });",
      'vi.setConfig({\n  // slow\n  "testTimeout": LIMIT,\n});',
      'it("name", () => { const half = total! / 2; }, 5);',
      'it("name", () => { const half = total!! / 2; }, 5);',
      'it("name", () => { total++ / 2; }, 5);',
      'it("name", () => { const found = !!/[)]/.test(a); }, 5);',
      'it("name", () => { if (a)!!/[)]/.test(b); if (a)!/[)]/.test(b); }, 5);',
      'it("name", () => { { b(); }!!/[)]/.test(c); { b(); }!/[)]/.test(c); }, 5);',
      'it("name", () => { const half = f(a)!! / 2; }, 5);',
      'import { "a } b" as c, it as spec } from "vitest";\nspec("name", run, 5);',
      'const text = "import {";\nimport { it as spec } from "vitest";\nspec("name", run, 5);',
      'const re = /import {/;\nimport { it as spec } from "vitest";\nspec("name", run, 5);',
      'const text = "import * as";\nimport * as v from "vitest";\nv.it("name", run, 5);',
      'it("name", () => { "4" / 2; }, 5);',
      'it("name", () => { if (a) /[)]/.test(a); }, 5);',
      'it("name", () => { if (a) { b(); }\n  /[)]/.test(a); }, 5);',
    ];
    expect(cases.filter((text) => timeLimitLines(text).length !== 1)).toEqual([]);
    expect(timeLimitLines(source(['it("name", async () => {', "  await run(/[),]/, `${a})`); // ), 5)", "}, 60_000);"]))).toEqual([3]);
  });

  it("reports nothing without a limit, with 0, or for text in a string, a comment or a regex", () => {
    const cases = [
      'it("a, b)", async () => {});',
      "afterEach(clean);",
      'it("name", run, 0);',
      'it("name", { timeout: 0 }, run);',
      'it("name", { retry: 1 }, run);',
      "it(`name`, () => { wait(a, b, 60_000); }, );",
      'it.each([1, 2, 3])("name %s", (n) => {});',
      'expect(/x/.test(line, 1, 2)).toBe(true);',
      "const text = 'it(\"x\", run, 60_000);';",
      '// it("x", run, 60_000);',
      'await vi.waitFor(check, { timeout: 5000 });',
      'expect(config.test.testTimeout).toBe(0);',
      'export default { test: { testTimeout: 0, hookTimeout: 0 } };',
      'it.each<[string]>([["a"]])("name %s", run);',
      "onTestFinished(clean);",
      'it("name", () => { const refused = !/a)/.test(s); });',
      'it("name", () => { const half = f(a) / 2; });',
      'export default { test: { "testTimeout": 0, \'hookTimeout\': 0 /* none */ } };',
      'const text = \'{ "testTimeout": 5 }\';',
      'f(a, \'"testTimeout": 5\');',
      'f(a, // "hookTimeout": 5\n  b);',
      'expect(keys).toEqual(["testTimeout", "hookTimeout"]);',
      'const text = `import { it as spec } from "vitest"`;\nspec("name", run, 5);',
      "const text = 'import { it as spec } from \"vitest\"';\nspec(\"name\", run, 5);",
      'const text = `\nimport * as v from "vitest";\n`;\nv.it("name", run, 5);',
    ];
    expect(cases.filter((text) => timeLimitLines(text).length !== 0)).toEqual([]);
  });
});
