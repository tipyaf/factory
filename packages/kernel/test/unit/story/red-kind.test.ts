import { describe, expect, it } from "vitest";
import { checkRed, type RedCheck } from "../../../src/story/red.ts";

const FILE = "packages/kernel/test/unit/math.test.ts";
const EQUIVALENT = ".factory/mutation/equivalent.yaml";
const MATH = "packages/kernel/src/math.ts";
const AC1 = "REQ-010/S-1/AC-1";
const AC2 = "REQ-010/S-1/AC-2";
/** Spelled apart so that scripts/check-tests.ts does not take the fixture text for a skipped test. */
const SKIP = "skip";
const TESTS: RedCheck = {
  kind: "tests",
  changed: [FILE, EQUIVALENT],
  testDir: "packages/kernel/test",
  criteria: [AC1, AC2],
  sources: { [FILE]: `it("${AC1} doubles", () => {});\nit("${AC2} halves", () => {});\n` },
  results: [{ file: FILE, tests: [{ title: `${AC1} doubles`, status: "passed" }, { title: `${AC2} halves`, status: "failed" }] }],
  predictedFiles: [EQUIVALENT, MATH],
};

describe("REQ-016/S-6 red gate of a test-only story", () => {
  it("REQ-016/S-6/AC-2 a story test that does not pass is refused; passing tests and a predicted file outside src are accepted", () => {
    const problems = checkRed(TESTS);
    expect(problems.map((item) => item.code)).toEqual(["RED_TEST_FAILING"]);
    expect(problems[0]?.message).toContain(`${AC2} halves`);
    expect(problems[0]?.message).toContain(FILE);

    const helper = checkRed({
      ...TESTS,
      sources: { [FILE]: `it("${AC1} doubles", () => {});\nit("${AC2} halves", () => {});\nit("helper agrees", () => {});\n` },
      results: [{ file: FILE, tests: [{ title: `${AC1} doubles`, status: "passed" }, { title: `${AC2} halves`, status: "passed" }, { title: "helper agrees", status: "failed" }] }],
    });
    expect(helper.map((item) => item.code)).toEqual(["RED_TEST_FAILING"]);
    expect(helper[0]?.message).toContain("helper agrees");

    const skipped = checkRed({
      ...TESTS,
      sources: { [FILE]: `describe.${SKIP}("owned", () => {\n  it("${AC1} doubles", () => {});\n  it("${AC2} halves", () => {});\n});\n` },
      results: [{ file: FILE, tests: [{ title: `${AC1} doubles`, status: "skipped" }, { title: `${AC2} halves`, status: "skipped" }] }],
    });
    expect(skipped.length).toBeGreaterThan(0);
    expect(skipped.map((item) => item.message).join("\n")).toContain(`${AC1} doubles`);
  });

  it("REQ-016/S-6/AC-2 code under src is refused: a changed file is RED_TOUCHED_CODE and a missing predicted module RED_LOAD_ERROR", () => {
    const problems = checkRed({ ...TESTS, changed: [FILE, EQUIVALENT, MATH] });
    expect(problems.map((item) => item.code).sort()).toEqual(["RED_TEST_FAILING", "RED_TOUCHED_CODE"]);
    expect(problems.find((item) => item.code === "RED_TOUCHED_CODE")?.path).toBe(MATH);

    const missing = "Cannot find module '../../src/math.ts' imported from /x/math.test.ts";
    const unloaded = checkRed({ ...TESTS, results: [{ file: FILE, loadError: missing, tests: [] }] });
    expect(unloaded.map((item) => item.code)).toContain("RED_LOAD_ERROR");
    expect(unloaded.find((item) => item.code === "RED_LOAD_ERROR")?.path).toBe(FILE);
  });

  it("REQ-016/S-6/AC-2 all story tests passing is a good red", () => {
    const passing = [{ file: FILE, tests: [{ title: `${AC1} doubles`, status: "passed" }, { title: `${AC2} halves`, status: "passed" }] }];
    expect(checkRed({ ...TESTS, results: passing })).toEqual([]);
  });
});

describe("REQ-064/S-1 red gate and the result of each story test file", () => {
  const OTHER = "packages/kernel/test/unit/half.test.ts";
  const PASSING = [{ title: `${AC1} doubles`, status: "passed" }, { title: `${AC2} halves`, status: "passed" }];
  const FAILING = [{ title: `${AC1} doubles`, status: "failed" }, { title: `${AC2} halves`, status: "failed" }];
  const ENDED_BADLY = { name: "unit", code: 1, output: "Error: late rejection\n", files: [FILE] };
  const CODE: RedCheck = { ...TESTS, kind: "code", changed: [FILE] };

  it("REQ-064/S-1/AC-3 a story test file with no result is refused by its name although another one has a result", () => {
    const testRun = { files: [FILE, OTHER], unreadable: [], runs: [ENDED_BADLY] };
    const noResult = { code: "RED_NO_RESULT", message: `the run gave no result for the story's test files: ${OTHER}`, line: 1 };
    expect(checkRed({ ...CODE, results: [{ file: FILE, tests: FAILING }], testRun })).toEqual([noResult]);
    // for a test-only story a file with no test and no load error has no result
    const empty = [{ file: FILE, tests: PASSING }, { file: OTHER, tests: [] }];
    expect(checkRed({ ...TESTS, results: empty, testRun: { ...testRun, runs: [{ ...ENDED_BADLY, code: 0 }] } })).toEqual([noResult]);
  });

  it("REQ-064/S-1/AC-3 a hidden failure refuses a test-only story and says nothing about a code story", () => {
    const testRun = { files: [FILE], unreadable: [], runs: [ENDED_BADLY] };
    const fileFailed = [{ file: FILE, fileError: "Error: teardown broke", tests: PASSING }];
    const failedFile = checkRed({ ...TESTS, results: fileFailed, testRun });
    expect(failedFile.map((item) => [item.code, item.path])).toEqual([["TEST_FILE_FAILED", FILE]]);
    const failedRun = checkRed({ ...TESTS, results: [{ file: FILE, tests: PASSING }], testRun });
    expect(failedRun.map((item) => item.code)).toEqual(["TEST_RUN_FAILED"]);
    expect(failedRun[0]?.message).toContain("late rejection");

    expect(checkRed({ ...CODE, results: [{ file: FILE, tests: FAILING }], testRun })).toEqual([]);
    const hidden = [{ file: FILE, tests: FAILING }, { file: OTHER, fileError: "Error: teardown broke", tests: [{ title: "later", status: "skipped" }] }];
    const twoRuns = { files: [FILE, OTHER], unreadable: [], runs: [ENDED_BADLY, { ...ENDED_BADLY, name: "integration", files: [OTHER] }] };
    expect(checkRed({ ...CODE, results: hidden, testRun: twoRuns })).toEqual([]);
  });
});
