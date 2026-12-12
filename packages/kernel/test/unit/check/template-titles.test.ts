import { describe, expect, it } from "vitest";
import { checkCoverage, testTitles } from "../../../src/check/coverage.ts";

describe("REQ-019/S-2 template titles", () => {
  it("REQ-019/S-2/AC-1 reads escapes, strings, nested templates and braces to the template's real end", () => {
    const source = [
      "it(`REQ-010/S-1/AC-1 says \\` hi`, () => {});",
      "it(`REQ-010/S-1/AC-2 ${f(\"}`\", '{')} done`, () => {});",
      "it(`REQ-010/S-1/AC-3 ${`in${x}`} end`, () => {});",
      "it(`REQ-010/S-1/AC-4 ${ {a: 1}.a } costs $5 and {x}`, () => {});",
      'test(  "REQ-010/S-1/AC-5 spaced", () => {});',
      "it(`REQ-010/S-1/AC-6 ${x",
    ].join("\n");
    expect(testTitles(source)).toEqual([
      "REQ-010/S-1/AC-1 says \\` hi",
      "REQ-010/S-1/AC-2 ${f(\"}`\", '{')} done",
      "REQ-010/S-1/AC-3 ${`in${x}`} end",
      "REQ-010/S-1/AC-4 ${ {a: 1}.a } costs $5 and {x}",
      "REQ-010/S-1/AC-5 spaced",
    ]);
  });

  it("REQ-019/S-2/AC-1 gives no title for a template whose closing backtick is escaped", () => {
    const source = "it(`REQ-010/S-1/AC-6 open \\`";
    expect(testTitles(source)).toEqual([]);
  });

  it("REQ-019/S-2/AC-2 ends a string in an interpolation at its unescaped quote", () => {
    const source = [
      'it(`REQ-010/S-1/AC-7 ${"\\"`"} ok`, () => {});',
      'it("REQ-010/S-1/AC-9 next", () => {});',
    ].join("\n");
    expect(testTitles(source)).toEqual(['REQ-010/S-1/AC-7 ${"\\"`"} ok', "REQ-010/S-1/AC-9 next"]);
  });

  it("REQ-019/S-2/AC-2 ends an unterminated string in an interpolation at its line", () => {
    const source = ["it(`REQ-010/S-1/AC-8 ${'unterminated", "} x`, () => {});"].join("\n");
    expect(testTitles(source)).toEqual(["REQ-010/S-1/AC-8 ${'unterminated\n} x"]);
  });

  it("REQ-019/S-2/AC-3 names an AC only by a whole leading AC ID", () => {
    const problems = checkCoverage({
      stories: [
        { id: "REQ-010/S-1", criteria: ["REQ-010/S-1/AC-1", "REQ-010/S-1/AC-2"], budget: 3 },
        { id: "REQ-010/S-12", criteria: ["REQ-010/S-12/AC-1"], budget: 3 },
      ],
      titles: [
        { file: "a", title: "REQ-010/S-1/AC-1: colon" },
        { file: "a", title: "REQ-010/S-1/AC-2x letter" },
        { file: "a", title: "REQ-010/S-1/AC-19 not AC-1" },
        { file: "a", title: "helper works" },
        { file: "a", title: "see REQ-010/S-1/AC-9" },
        { file: "b", title: "REQ-010/S-12/AC-10 stray" },
        { file: "b", title: "REQ-010/S-12/AC-1 ok" },
      ],
    });
    expect(problems.map((p) => p.code)).toEqual(["TEST_UNKNOWN_AC", "TEST_UNKNOWN_AC"]);
    const inA = problems.find((p) => p.file === "a");
    const inB = problems.find((p) => p.file === "b");
    expect(inA?.message).toContain("REQ-010/S-1/AC-19");
    expect(inB?.message).toContain("REQ-010/S-12/AC-10");
  });

  it("REQ-019/S-2/AC-3 does not count a title that only mentions an AC ID", () => {
    const problems = checkCoverage({
      stories: [{ id: "REQ-010/S-1", criteria: ["REQ-010/S-1/AC-1"], budget: 3 }],
      titles: [{ file: "a", title: "see REQ-010/S-1/AC-1" }],
    });
    expect(problems.map((p) => p.code)).toEqual(["AC_UNTESTED"]);
  });
});
