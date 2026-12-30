import { describe, expect, it } from "vitest";
import { disabledTestLines, timeLimitLines } from "../../../src/check/test-rules.ts";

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
    const text = source([
      "// it's here",
      'it.skip("a", () => {});',
      '/* a "quote */ test.only("b", () => {});',
      "const s = 'open",
      'describe.skip("c", () => {});',
    ]);
    expect(disabledTestLines(text)).toEqual([2, 3, 5]);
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

const disabledTestLinesAt = disabledTestLines as unknown as (text: string, path?: string) => number[];
const HOST_PATH = "packages/kernel/test/integration/host/x.test.ts";
const DARWIN_BLOCK = 'describe.runIf(process.platform === "darwin")("x", () => {});';

describe("REQ-045/S-1 a platform block in a host test passes the disabled-test check", () => {
  it("REQ-045/S-1/AC-4 a host test may run or skip a block on the darwin or linux platform", () => {
    expect(disabledTestLinesAt(DARWIN_BLOCK, HOST_PATH)).toEqual([]);
    expect(disabledTestLinesAt('it.skipIf(process.platform !== "linux")("x", () => {});', HOST_PATH)).toEqual([]);
  });

  it("REQ-045/S-1/AC-4 any other condition, platform or disabled test on the line stays refused in a host test", () => {
    expect(disabledTestLinesAt(DARWIN_BLOCK, HOST_PATH)).toEqual([]);
    const refused = [
      'describe.runIf(process.env.CI)("x", () => {});',
      'describe.runIf(process.platform === "darwin" || flaky)("x", () => {});',
      'it.skip("x", () => {});',
      'it.runIf(process.platform === "aix")("x", () => {});',
      'describe.runIf(process.platform === "linux")("x", () => { it.skip("y", () => {}); });',
    ];
    for (const text of refused) expect(disabledTestLinesAt(text, HOST_PATH), text).toEqual([1]);
  });

  it("REQ-045/S-1/AC-4 a platform block outside the host test folder, or with no path, stays refused", () => {
    expect(disabledTestLinesAt(DARWIN_BLOCK, HOST_PATH)).toEqual([]);
    expect(disabledTestLinesAt(DARWIN_BLOCK, "packages/kernel/test/unit/x.test.ts")).toEqual([1]);
    expect(disabledTestLinesAt(DARWIN_BLOCK)).toEqual([1]);
  });

  it("REQ-045/S-1/AC-4 a platform block followed by a chained .only, .skip or .todo stays refused in a host test", () => {
    const refused = [
      'describe.runIf(process.platform === "darwin").only("x", () => { it("y", () => {}); });',
      'it.skipIf(process.platform !== "linux").skip("z", () => {});',
      'it.runIf(process.platform === "linux").todo("t");',
    ];
    for (const text of refused) expect(disabledTestLinesAt(text, HOST_PATH), text).toEqual([1]);
    const nextLine = ['describe.runIf(process.platform === "linux")', '  .skip("w", () => { it("v", () => {}); });'].join("\n");
    expect(disabledTestLinesAt(nextLine, HOST_PATH)).toEqual([2]);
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
    ];
    expect(cases.filter((text) => timeLimitLines(text).length !== 0)).toEqual([]);
  });
});
