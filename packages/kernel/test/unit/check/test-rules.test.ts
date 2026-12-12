import { describe, expect, it } from "vitest";
import { disabledTestLines } from "../../../src/check/test-rules.ts";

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
