import { describe, expect, it } from "vitest";
import { findForbidden } from "../../../src/check/forbidden.ts";

const SOURCE = "packages/kernel/src/a.ts";
const TEST_DIR = "packages/kernel/test";

function fileDiff(path: string, hunk: readonly string[]): string {
  return [
    `diff --git a/${path} b/${path}`,
    "index 1111111..2222222 100644",
    `--- a/${path}`,
    `+++ b/${path}`,
    ...hunk,
    "",
  ].join("\n");
}

describe("findForbidden reads hunks as git writes them", () => {
  it("REQ-019/S-3/AC-1 reads a header without counts and a header with several-digit counts", () => {
    const short = fileDiff(SOURCE, [
      "@@ -1 +1 @@",
      "-const a = 1;",
      "+// eslint-disable-next-line",
    ]);
    const long = fileDiff(SOURCE, [
      "@@ -100,12 +100,13 @@",
      " const a = 1;",
      "+// eslint-disable-next-line",
    ]);
    const shortProblems = findForbidden({
      diff: short,
      patterns: ["eslint-disable"],
      testDir: TEST_DIR,
    });
    const longProblems = findForbidden({
      diff: long,
      patterns: ["eslint-disable"],
      testDir: TEST_DIR,
    });
    expect(shortProblems).toHaveLength(1);
    expect(shortProblems[0]).toMatchObject({
      code: "FORBIDDEN_PATTERN",
      path: SOURCE,
      line: 1,
    });
    expect(longProblems).toHaveLength(1);
    expect(longProblems[0]).toMatchObject({
      code: "FORBIDDEN_PATTERN",
      path: SOURCE,
      line: 101,
    });
  });

  it("REQ-019/S-3/AC-1 skips a no-newline marker without ending the hunk", () => {
    const diff = fileDiff(SOURCE, [
      "@@ -5,2 +5,2 @@",
      " const a = 1;",
      "-const b = 2",
      "\\ No newline at end of file",
      "+const b = 2; // eslint-disable-line",
      "\\ No newline at end of file",
    ]);
    const problems = findForbidden({
      diff,
      patterns: ["eslint-disable"],
      testDir: TEST_DIR,
    });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({
      code: "FORBIDDEN_PATTERN",
      path: SOURCE,
      line: 6,
    });
  });

  it("REQ-019/S-3/AC-2 tests an anchored pattern against the added text without its mark", () => {
    const diff = fileDiff(SOURCE, [
      "@@ -1,1 +1,2 @@",
      " const a = 1;",
      "+console.log(a);",
    ]);
    const problems = findForbidden({
      diff,
      patterns: ["^console\\.log"],
      testDir: TEST_DIR,
    });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({
      code: "FORBIDDEN_PATTERN",
      path: SOURCE,
      line: 2,
    });
  });

  it("REQ-019/S-3/AC-2 a test folder written with a trailing slash still covers its files", () => {
    const diff = fileDiff("packages/kernel/test/unit/a.test.ts", [
      "@@ -1,1 +1,2 @@",
      " const a = 1;",
      "+// eslint-disable-next-line",
    ]);
    expect(
      findForbidden({
        diff,
        patterns: ["eslint-disable"],
        testDir: `${TEST_DIR}/`,
      }),
    ).toEqual([]);
  });
});
