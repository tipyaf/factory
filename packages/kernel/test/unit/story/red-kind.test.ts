import { describe, expect, it } from "vitest";
import { checkRed, type RedCheck } from "../../../src/story/red.ts";

const FILE = "packages/kernel/test/unit/math.test.ts";
const EQUIVALENT = ".factory/mutation/equivalent.yaml";
const MATH = "packages/kernel/src/math.ts";
const AC1 = "REQ-010/S-1/AC-1";
const AC2 = "REQ-010/S-1/AC-2";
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
  it("REQ-016/S-6/AC-2 a failing test is RED_TEST_FAILING; passing tests and a predicted file outside src are accepted", () => {
    const problems = checkRed(TESTS);
    expect(problems.map((item) => item.code)).toEqual(["RED_TEST_FAILING"]);
    expect(problems[0]?.message).toContain(`${AC2} halves`);
    expect(problems[0]?.message).toContain(FILE);
  });

  it("REQ-016/S-6/AC-2 a changed file under src is RED_TOUCHED_CODE even when predicted", () => {
    const problems = checkRed({ ...TESTS, changed: [FILE, EQUIVALENT, MATH] });
    expect(problems.map((item) => item.code).sort()).toEqual(["RED_TEST_FAILING", "RED_TOUCHED_CODE"]);
    expect(problems.find((item) => item.code === "RED_TOUCHED_CODE")?.path).toBe(MATH);
  });

  it("REQ-016/S-6/AC-2 all story tests passing is a good red", () => {
    const passing = [{ file: FILE, tests: [{ title: `${AC1} doubles`, status: "passed" }, { title: `${AC2} halves`, status: "passed" }] }];
    expect(checkRed({ ...TESTS, results: passing })).toEqual([]);
  });
});
