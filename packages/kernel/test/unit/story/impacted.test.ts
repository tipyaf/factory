import { describe, expect, it } from "vitest";
import { impactedTests } from "../../../src/story/impacted.ts";

const IMPORTS: Readonly<Record<string, readonly string[]>> = {
  "t1.test.ts": ["a.ts"],
  "a.ts": ["b.ts"],
  "t2.test.ts": ["c.ts"],
  "t3.test.ts": ["b.ts"],
  "b.ts": ["a.ts"],
};
const TEST_FILES = ["t1.test.ts", "t2.test.ts", "t3.test.ts"];

describe("REQ-015/S-3 the tests impacted by a change", () => {
  it("REQ-015/S-3/AC-1 returns the test whose import closure holds a changed file, not a changed test", () => {
    expect(impactedTests({ imports: IMPORTS, changed: ["b.ts", "t3.test.ts"], testFiles: TEST_FILES })).toEqual(["t1.test.ts"]);
  });

  it("REQ-015/S-3/AC-1 returns nothing when no test reaches a changed file", () => {
    expect(impactedTests({ imports: IMPORTS, changed: ["d.ts", "t3.test.ts"], testFiles: TEST_FILES })).toEqual([]);
  });

  it("REQ-015/S-3/AC-1 returns the impacted tests sorted and without duplicates", () => {
    expect(impactedTests({ imports: IMPORTS, changed: ["c.ts", "b.ts", "a.ts", "c.ts"], testFiles: [...TEST_FILES].reverse() })).toEqual([
      "t1.test.ts",
      "t2.test.ts",
      "t3.test.ts",
    ]);
  });
});
