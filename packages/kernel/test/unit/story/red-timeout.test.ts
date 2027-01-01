import { describe, expect, it } from "vitest";
import { checkRed, type RedCheck, type TestFileResult } from "../../../src/story/red.ts";
import { readTestReport } from "../../../src/story/test-report.ts";

const FILE = "packages/kernel/test/unit/math.test.ts";
const OTHER = "packages/kernel/test/unit/half.test.ts";
const AC1 = "REQ-010/S-1/AC-1";
const AC2 = "REQ-010/S-1/AC-2";
const DOUBLES = `${AC1} doubles`;
const HALVES = `${AC2} halves`;
const TEST_TIMEOUT = 'Error: Test timed out in 5000ms.\nIf this is a long-running test, pass a timeout value as the last argument or configure it globally with "testTimeout".';
const HOOK_TIMEOUT = 'Error: Hook timed out in 10000ms.\nIf this is a long-running hook, pass a timeout value as the last argument or configure it globally with "hookTimeout".';
/** An assertion that speaks of a time-out is not one. */
const ASSERTION = "AssertionError: expected 'the request timed out' to be 'done'";

/** One test of a file's result, with the failure messages its report holds. */
function ran(title: string, status: string, ...failureMessages: readonly string[]): TestFileResult["tests"][number] {
  const test = { title, status, failureMessages };
  return test;
}

/** The problems of a red gate whose run ended with exit code 1. */
function problems(kind: "code" | "tests", results: readonly TestFileResult[]): { readonly code: string; readonly message: string; readonly path?: string | undefined }[] {
  const files = results.map((result) => result.file);
  const check: RedCheck = {
    kind,
    changed: files,
    testDir: "packages/kernel/test",
    criteria: [AC1, AC2],
    sources: { [FILE]: `it("${DOUBLES}", () => {});\nit("${HALVES}", () => {});\n` },
    results,
    predictedFiles: [],
    testRun: { files, unreadable: [], runs: [{ name: "unit", code: 1, output: "1 failed\n", files }] },
  };
  return checkRed(check);
}

/** The one problem of the gate: a time-out of this file. */
function expectTimeout(kind: "code" | "tests", result: TestFileResult, title?: string): void {
  const found = problems(kind, [result]);
  expect(found.map((item) => [item.code, item.path]), JSON.stringify(found)).toEqual([["RED_TEST_TIMEOUT", result.file]]);
  expect(found[0]?.message).toContain(title ?? result.file);
}

describe("REQ-086/S-3 red gate and a test that ran out of time", () => {
  it("REQ-086/S-3/AC-1 a test out of time is reported with its title, alone and beside a test that fails on an assertion", () => {
    expectTimeout("code", { file: FILE, tests: [ran(DOUBLES, "failed", TEST_TIMEOUT)] }, DOUBLES);
    expectTimeout("code", { file: FILE, tests: [ran(DOUBLES, "failed", TEST_TIMEOUT), ran(HALVES, "failed", ASSERTION)] }, DOUBLES);
    // any of the messages counts, and a hook of the test too
    expectTimeout("code", { file: FILE, tests: [ran(DOUBLES, "failed", ASSERTION, HOOK_TIMEOUT), ran(HALVES, "failed", ASSERTION)] }, DOUBLES);
  });

  it("REQ-086/S-3/AC-1 a test that names no criterion is reported in a tests-only story only", () => {
    const tests = [ran("helper agrees", "failed", TEST_TIMEOUT), ran(DOUBLES, "failed", ASSERTION), ran(HALVES, "failed", ASSERTION)];
    expect(problems("code", [{ file: FILE, tests }])).toEqual([]);
    expectTimeout("tests", { file: FILE, tests: [ran("helper agrees", "failed", TEST_TIMEOUT), ran(DOUBLES, "passed"), ran(HALVES, "passed")] }, "helper agrees");
  });

  it("REQ-086/S-3/AC-1 the reader of the report keeps the failure messages and refuses those of a wrong form", () => {
    const report = (failureMessages: unknown): string =>
      JSON.stringify({ testResults: [{ name: "/repo/math.test.ts", status: "failed", assertionResults: [{ title: DOUBLES, status: "failed", failureMessages }] }] });
    expect(readTestReport(report([TEST_TIMEOUT]))).toEqual(JSON.parse(report([TEST_TIMEOUT])));
    // Vitest writes `null` for a thrown value with no message: it hides no time-out beside it
    for (const messages of [[null], [TEST_TIMEOUT, null]]) expect(readTestReport(report(messages)), JSON.stringify(messages)).toBeDefined();
    expect(JSON.stringify(readTestReport(report([TEST_TIMEOUT, null])))).toContain("Test timed out in 5000ms.");
    for (const wrong of [TEST_TIMEOUT, 1, {}, [1], [TEST_TIMEOUT, 1]]) expect(readTestReport(report(wrong)), JSON.stringify(wrong)).toBeUndefined();
  });

  it("REQ-086/S-3/AC-2 a test out of time in a tests-only story is not a failing test, and another failing test still is", () => {
    expectTimeout("tests", { file: FILE, tests: [ran(DOUBLES, "failed", TEST_TIMEOUT), ran(HALVES, "passed")] }, DOUBLES);
    const both = problems("tests", [{ file: FILE, tests: [ran(DOUBLES, "failed", TEST_TIMEOUT), ran(HALVES, "failed", ASSERTION)] }]);
    expect(both.map((item) => item.code).sort()).toEqual(["RED_TEST_FAILING", "RED_TEST_TIMEOUT"]);
    expect(both.find((item) => item.code === "RED_TEST_FAILING")?.message).toContain(HALVES);
  });

  it("REQ-086/S-3/AC-2 a file whose hook ran out of time is reported with its path in every story, and its tests are not judged", () => {
    for (const kind of ["code", "tests"] as const) {
      expectTimeout(kind, { file: FILE, fileError: HOOK_TIMEOUT, tests: [ran(DOUBLES, "skipped"), ran(HALVES, "skipped")] });
      expectTimeout(kind, { file: FILE, loadError: HOOK_TIMEOUT, tests: [] });
      // `afterAll`: the tests ran before the hook
      expectTimeout(kind, { file: FILE, fileError: HOOK_TIMEOUT, tests: [ran(DOUBLES, "passed"), ran(HALVES, "passed")] });
    }
  });

  it("REQ-086/S-3/AC-2 a file out of time hides neither a file that cannot load nor a failing test of another file", () => {
    const late = { file: FILE, fileError: HOOK_TIMEOUT, tests: [ran(DOUBLES, "skipped")] };
    const pairs = (kind: "code" | "tests", other: TestFileResult): unknown[] => problems(kind, [late, other]).map((item) => `${item.code} ${item.path ?? ""}`).sort();
    expect(pairs("code", { file: OTHER, loadError: "SyntaxError: bad", tests: [] })).toEqual([`RED_LOAD_ERROR ${OTHER}`, `RED_TEST_TIMEOUT ${FILE}`]);
    const failing = problems("tests", [late, { file: OTHER, tests: [ran(HALVES, "failed", ASSERTION)] }]);
    expect(failing.map((item) => item.code).sort()).toEqual(["RED_TEST_FAILING", "RED_TEST_TIMEOUT"]);
  });
});
