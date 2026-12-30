import { describe, expect, it } from "vitest";
import { findForbidden } from "../../../src/check/forbidden.ts";

const SOURCE = "packages/kernel/src/a.ts";
const TEST_DIR = "packages/kernel/test";

function sourceDiff(hunk: readonly string[]): string {
  return [
    `diff --git a/${SOURCE} b/${SOURCE}`,
    "index 1111111..2222222 100644",
    `--- a/${SOURCE}`,
    `+++ b/${SOURCE}`,
    ...hunk,
    "",
  ].join("\n");
}

describe("findForbidden", () => {
  it("REQ-008/S-4/AC-1 reports an added line with its new line number", () => {
    const diff = sourceDiff([
      "@@ -10,3 +10,4 @@",
      " const a = 1;",
      "+const b = 2;",
      "+// eslint-disable-next-line",
      " const c = 3;",
      " const d = 4;",
    ]);
    const problems = findForbidden({ diff, patterns: ["eslint-disable"], testDir: TEST_DIR });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({ code: "FORBIDDEN_PATTERN", path: SOURCE, line: 12 });
    expect(problems[0]?.message).toContain("eslint-disable");
  });

  it("REQ-008/S-4/AC-1 reports nothing when no added line matches", () => {
    const diff = sourceDiff(["@@ -10,3 +10,4 @@", " const a = 1;", "+const b = 2;", " const c = 3;", " const d = 4;"]);
    expect(findForbidden({ diff, patterns: ["eslint-disable"], testDir: TEST_DIR })).toEqual([]);
  });

  it("REQ-008/S-4/AC-1 counts new line numbers across a second hunk", () => {
    const diff = sourceDiff([
      "@@ -1,2 +1,3 @@",
      " const a = 1;",
      "+const b = 2;",
      " const c = 3;",
      "@@ -40,2 +41,3 @@",
      " const x = 1;",
      "-const y = 2;",
      "+// eslint-disable-next-line",
      "+const y = 3;",
    ]);
    const problems = findForbidden({ diff, patterns: ["eslint-disable"], testDir: TEST_DIR });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({ code: "FORBIDDEN_PATTERN", path: SOURCE, line: 42 });
  });

  it("REQ-008/S-4/AC-2 ignores removed and context lines and added lines under the test folder", () => {
    const testFile = "packages/kernel/test/unit/a.test.ts";
    const diff = [
      sourceDiff([
        "@@ -10,3 +10,2 @@",
        " // eslint-disable-next-line",
        "-// eslint-disable-next-line",
        " const c = 3;",
      ]),
      `diff --git a/${testFile} b/${testFile}`,
      "index 3333333..4444444 100644",
      `--- a/${testFile}`,
      `+++ b/${testFile}`,
      "@@ -1,1 +1,2 @@",
      ' import { it } from "vitest";',
      '+const pattern = "eslint-disable";',
      "",
    ].join("\n");
    expect(findForbidden({ diff, patterns: ["eslint-disable"], testDir: TEST_DIR })).toEqual([]);
  });

  it("REQ-008/S-4/AC-2 still checks a source file whose path only starts like the test folder", () => {
    const lookalike = "packages/kernel/test-utils/a.ts";
    const diff = [
      `diff --git a/${lookalike} b/${lookalike}`,
      "new file mode 100644",
      "index 0000000..5555555",
      "--- /dev/null",
      `+++ b/${lookalike}`,
      "@@ -0,0 +1,1 @@",
      "+// eslint-disable-next-line",
      "",
    ].join("\n");
    const problems = findForbidden({ diff, patterns: ["eslint-disable"], testDir: TEST_DIR });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({ code: "FORBIDDEN_PATTERN", path: lookalike, line: 1 });
  });

  it("REQ-008/S-4/AC-3 reports an invalid pattern and still applies the others", () => {
    const diff = sourceDiff(["@@ -1,1 +1,2 @@", " const a = 1;", "+// @ts-ignore"]);
    const problems = findForbidden({ diff, patterns: ["(", "@ts-ignore"], testDir: TEST_DIR });
    const invalid = problems.filter((item) => item.code === "PATTERN_INVALID");
    const forbidden = problems.filter((item) => item.code === "FORBIDDEN_PATTERN");
    expect(problems).toHaveLength(2);
    expect(invalid).toHaveLength(1);
    expect(invalid[0]?.message).toContain("(");
    expect(forbidden).toHaveLength(1);
    expect(forbidden[0]).toMatchObject({ path: SOURCE, line: 2 });
    expect(forbidden[0]?.message).toContain("@ts-ignore");
  });

  it("REQ-008/S-4/AC-3 reports one PATTERN_INVALID even when nothing is added", () => {
    const diff = sourceDiff(["@@ -1,2 +1,1 @@", " const a = 1;", "-// @ts-ignore"]);
    const problems = findForbidden({ diff, patterns: ["(", "@ts-ignore"], testDir: TEST_DIR });
    expect(problems).toHaveLength(1);
    expect(problems[0]?.code).toBe("PATTERN_INVALID");
  });

  it.each([
    { name: "a file whose name git quotes", head: '+++ "b/packages/kernel/src/a\\"b.ts"', line: "+// @ts-ignore", path: 'packages/kernel/src/a"b.ts' },
    { name: "a file in UTF-16", head: `+++ b/${SOURCE}`, line: "+// @ts-ignore".replace(/./g, "$&\0"), path: SOURCE },
  ])("REQ-008/S-4/AC-1 reads the added lines of $name", ({ head, line, path }) => {
    const diff = `diff --git a/x b/x\n--- /dev/null\n${head}\n@@ -0,0 +1 @@\n${line}\n`;
    expect(findForbidden({ diff, patterns: ["@ts-ignore"], testDir: TEST_DIR })).toMatchObject([{ path, line: 1 }]);
  });
});
