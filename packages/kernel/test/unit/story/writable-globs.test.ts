import { describe, expect, it } from "vitest";
import { matchesWritable, outOfScope } from "../../../src/story/scope.ts";

describe("REQ-019/S-3 writable paths and globs", () => {
  it("REQ-019/S-3/AC-3 returns the out-of-scope paths sorted", () => {
    const before = { "z.ts": "1", "a.ts": "1" };
    const after = { "z.ts": "2", "a.ts": "2", "m.ts": "3" };
    expect(outOfScope({ before, after, writable: [] })).toEqual([
      "a.ts",
      "m.ts",
      "z.ts",
    ]);
  });

  const cases: readonly (readonly [string, string, boolean])[] = [
    ["src/a.ts", "src/a.ts", true],
    ["src/a.ts", "src/**/a.ts", true],
    ["src/x/y/a.ts", "src/**/a.ts", true],
    ["src/x/b.ts", "src/**/a.ts", false],
    ["src/xa.ts", "src/**/a.ts", false],
    ["src/a/b.ts", "src/*", false],
    ["src/a.ts", "src/*", true],
    ["src/a/b.ts", "src/*.ts", false],
    ["src/xts", "src/*.ts", false],
    ["src/a.ts", "src/?.ts", true],
    ["src/ab.ts", "src/?.ts", false],
    ["src/a/b", "src/a?b", false],
    ["src/a/b.ts", "src/**", true],
    ["src/.x/a.ts", "src/**/*.ts", true],
    ["x/src/a.ts", "src/**", false],
  ];

  it("REQ-019/S-3/AC-4 matches each glob form as it says, and nothing more", () => {
    expect(cases.map(([path, glob]) => matchesWritable(path, glob))).toEqual(
      cases.map(([, , expected]) => expected),
    );
  });
});
