import { describe, expect, it } from "vitest";
import { checkRed, storyTestFiles, type RedCheck } from "../../../src/story/red.ts";

const STORY_FILE = "packages/kernel/test/unit/math.test.ts";
const OTHER_FILE = "packages/kernel/test/unit/name.test.ts";
const AC1 = "REQ-010/S-1/AC-1";
const BASE: RedCheck = {
  changed: [STORY_FILE, OTHER_FILE],
  testDir: "packages/kernel/test",
  criteria: [AC1],
  sources: { [STORY_FILE]: `it("${AC1} doubles", () => {});\n` },
  results: [],
  predictedFiles: ["packages/kernel/src/math.ts"],
};

function codes(results: RedCheck["results"]): string[] {
  return checkRed({ ...BASE, results }).map((item) => `${item.code} ${item.message}`);
}

describe("REQ-006/S-8 story test files", () => {
  it("REQ-006/S-8/AC-1 naming files and changed test files under the test folder", () => {
    const files = storyTestFiles({
      naming: ["t/unit/a.test.ts"],
      changed: ["t/unit/b.test.ts", "t/unit/a.test.ts", "t/support/h.ts", "src/x.ts"],
      testDir: "t",
    });
    expect(files).toEqual(["t/unit/a.test.ts", "t/unit/b.test.ts"]);
  });

  it("REQ-006/S-8/AC-1 changed test files outside the test folder are left out", () => {
    const files = storyTestFiles({ naming: ["t/z.test.ts"], changed: ["tx/c.test.ts", "other/t/d.test.ts", "t.test.ts", "t/a.test.ts"], testDir: "t" });
    expect(files).toEqual(["t/a.test.ts", "t/z.test.ts"]);
  });
});

describe("REQ-006/S-8 red gate on other tests", () => {
  it("REQ-006/S-8/AC-2 another file's passing test does not block red", () => {
    const results = [
      { file: STORY_FILE, tests: [{ title: `${AC1} doubles`, status: "failed" }] },
      { file: OTHER_FILE, tests: [{ title: "REQ-004/S-3/AC-1 keeps working", status: "passed" }, { title: "keeps the name", status: "failed" }] },
    ];
    expect(codes(results)).toEqual([]);
  });

  it("REQ-006/S-8/AC-2 only tests whose own title names the story's AC count as failing", () => {
    const results = [
      { file: STORY_FILE, tests: [{ title: `${AC1} doubles`, status: "skipped" }] },
      { file: OTHER_FILE, tests: [{ title: "keeps the name", status: "failed" }] },
    ];
    expect(codes(results)).toEqual(["RED_NOT_FAILING no story test fails"]);
    const passing = [{ file: STORY_FILE, tests: [{ title: `${AC1} doubles`, status: "passed" }] }];
    expect(codes(passing)).toEqual([`RED_NOT_FAILING ${STORY_FILE}: "${AC1} doubles" passes before any code is written`]);
  });
});
