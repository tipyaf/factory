import { describe, expect, it } from "vitest";
// Nothing of the kernel is loaded here: mutation.test.ts runs the unit tests of scripts/ in copies without its sources.
import { testLiterals } from "../../test-literals.ts";

/** Each literal as its kind and its text. */
const found = (source: string, path: string): readonly string[] | undefined =>
  testLiterals(source, path)?.map(({ kind, start, end }) => `${kind} ${source.slice(start, end)}`);

describe("the literals of a test file, read with a parser", () => {
  it("gives the strings, regexes, templates, JSX text and comments in their order, and no division", () => {
    expect(found("const a = 1. / 2; // it's\nconst b = [/[/'`]/, 'c', `d${\"e\"}f`]; /* g */", "a.test.ts")).toEqual([
      "comment // it's", "text /[/'`]/", "text 'c'", "template `d${", 'text "e"', "template }f`", "comment /* g */",
    ]);
    expect(found("const h = <b c='`'>it's</b>;", "a.test.tsx")).toEqual(["text '`'", "text it's"]);
  });

  it("takes the kind of code from the extension, in any letter case", () => {
    expect(["a.ts", "a.TS", "a.mTs", "a.cjs", "a.JS"].map((path) => found("f('a');", path))).toEqual(Array(5).fill(["text 'a'"]));
    for (const path of ["a.tsx", "a.TSX", "a.JSX"]) expect(found("const h = <b>it's</b>;", path), path).toEqual(["text it's"]);
    for (const path of ["a.ts", "a.TS"]) expect(found("const h = <T>'a';", path), path).toEqual(["text 'a'"]);
  });

  it("refuses a file that does not parse, and does not read one that is no JavaScript or TypeScript", () => {
    for (const path of ["a.test.ts", "a.test.TS"]) expect(() => testLiterals("const s = 'open", path), path).toThrow();
    for (const path of ["a.md", "a.vue", "a"]) expect(testLiterals("it's", path), path).toBeUndefined();
  });
});
