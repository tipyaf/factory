import { describe, expect, it } from "vitest";
import { parseTscOutput, redTypeProblems } from "../../../src/story/red-types.ts";

const A = "packages/kernel/test/unit/a.test.ts";
const B = "packages/kernel/test/unit/b.test.ts";
const X = "packages/kernel/src/x.ts";

const OUTPUT = [
  `${A}(2,26): error TS2307: Cannot find module '../../src/math.ts' or its corresponding type declarations.`,
  `${A}(4,10): error TS2339: Property 'triple' does not exist on type 'Calc'.`,
  `${A}(7,18): error TS7006: Parameter 'value' implicitly has an 'any' type.`,
  `${B}(9,12): error TS2339: Property 'triple' does not exist on type 'Calc'.`,
  `${X}(3,7): error TS2322: Type 'string' is not assignable to type 'number'.`,
  "",
].join("\n");

describe("REQ-015/S-2 red type check of the test files", () => {
  it("REQ-015/S-2/AC-1 reports the type errors the test author must fix", () => {
    const diagnostics = parseTscOutput(OUTPUT);
    expect(diagnostics.map((item) => [item.file, item.line, item.code])).toEqual([
      [A, 2, "TS2307"],
      [A, 4, "TS2339"],
      [A, 7, "TS7006"],
      [B, 9, "TS2339"],
      [X, 3, "TS2322"],
    ]);
    expect(diagnostics[2]?.message).toBe("Parameter 'value' implicitly has an 'any' type.");
    const problems = redTypeProblems({ diagnostics, testFiles: [A, B], extending: [A] });
    expect(problems.map((item) => [item.code, item.message, item.path])).toEqual([
      ["RED_TYPECHECK", `${A}:7 TS7006: Parameter 'value' implicitly has an 'any' type.`, A],
      ["RED_TYPECHECK", `${B}:9 TS2339: Property 'triple' does not exist on type 'Calc'.`, B],
    ]);
  });

  it("REQ-015/S-2/AC-1 skips other lines and leaves out every code a predicted file can still resolve", () => {
    const noise = ["Found 3 errors in 2 files.", "", `${A}(1,1): warning TS9999: not an error`, "  Some continuation text."].join("\n");
    expect(parseTscOutput(noise)).toEqual([]);
    const codes = ["TS2305", "TS2307", "TS2322", "TS2339", "TS2345", "TS2353", "TS2551", "TS2554", "TS2555", "TS2561", "TS2724", "TS2739", "TS2740", "TS2741", "TS2820"];
    const diagnostics = codes.map((code, index) => ({ file: A, line: index + 1, code, message: "unresolved" }));
    expect(redTypeProblems({ diagnostics, testFiles: [A], extending: [A] })).toEqual([]);
    expect(redTypeProblems({ diagnostics, testFiles: [A], extending: [] })).toHaveLength(codes.length);
    expect(redTypeProblems({ diagnostics: [{ file: A, line: 5, code: "TS4111", message: "index signature" }], testFiles: [A], extending: [A] })).toHaveLength(1);
  });
});
