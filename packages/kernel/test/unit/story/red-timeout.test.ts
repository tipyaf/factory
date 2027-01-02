import { describe, expect, it } from "vitest";
import { checkRed, type RedCheck, type TestFileResult } from "../../../src/story/red.ts";
import { fileResult, readTestReport } from "../../../src/story/test-report.ts";

const FILE = "packages/kernel/test/unit/math.test.ts";
const OTHER = "packages/kernel/test/unit/half.test.ts";
const AC1 = "REQ-010/S-1/AC-1";
const AC2 = "REQ-010/S-1/AC-2";
const DOUBLES = `${AC1} doubles`;
const HALVES = `${AC2} halves`;
const TEST_TIMEOUT = 'TestTimeoutError: Test timed out in 5000ms.\nIf this is a long-running test, pass a timeout value as the last argument or configure it globally with "testTimeout".';
/** A file has the message of its hook with no class name; a test has the class too. */
const FILE_TIMEOUT = 'Hook timed out in 10000ms.\nIf this is a long-running hook, pass a timeout value as the last argument or configure it globally with "hookTimeout".';
const HOOK_TIMEOUT = `HookTimeoutError: ${FILE_TIMEOUT}`;
/** An assertion that speaks of a time-out is not one. */
const ASSERTION = "AssertionError: expected 'the request timed out' to be 'done'";

/** One test of a file's result, with the failure messages its report holds. */
function ran(title: string, status: string, ...failureMessages: readonly string[]): TestFileResult["tests"][number] {
  const test = { title, status, failureMessages };
  return test;
}

/** The problems of a red gate whose run ended with this exit code. */
function problems(kind: "code" | "tests", results: readonly TestFileResult[], code = 1): { readonly code: string; readonly message: string; readonly path?: string | undefined }[] {
  const files = results.map((result) => result.file);
  const check: RedCheck = {
    kind,
    changed: files,
    testDir: "packages/kernel/test",
    criteria: [AC1, AC2],
    sources: { [FILE]: `it("${DOUBLES}", () => {});\nit("${HALVES}", () => {});\n` },
    results,
    predictedFiles: [],
    testRun: { files, unreadable: [], runs: [{ name: "unit", code, output: "1 failed\n", files }] },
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
  it("REQ-086/S-3/AC-1 a test out of time, by its own limit or by the one of a hook, is reported with its title, alone and beside a test that fails on an assertion", () => {
    expectTimeout("code", { file: FILE, tests: [ran(DOUBLES, "failed", TEST_TIMEOUT)] }, DOUBLES);
    expectTimeout("code", { file: FILE, tests: [ran(DOUBLES, "failed", TEST_TIMEOUT), ran(HALVES, "failed", ASSERTION)] }, DOUBLES);
    // any of the messages counts, and a hook of the test too
    expectTimeout("code", { file: FILE, tests: [ran(DOUBLES, "failed", ASSERTION, HOOK_TIMEOUT), ran(HALVES, "failed", ASSERTION)] }, DOUBLES);
    // a hook around the tests, and a limit that is a fraction
    const around = (hook: string, phase: string): string => `The ${phase} phase of "${hook}" hook timed out after 50ms.`;
    for (const phase of ["setup", "teardown"]) {
      for (const message of [`Error: ${around("aroundEach", phase)}`, `Error: ${around("aroundEach", phase)}\n    at math.test.ts:1:1`]) {
        expectTimeout("code", { file: FILE, tests: [ran(DOUBLES, "failed", message), ran(HALVES, "failed", ASSERTION)] }, DOUBLES);
      }
      expectTimeout("code", { file: FILE, fileError: around("aroundAll", phase), tests: [ran(DOUBLES, "skipped")] });
    }
    for (const message of [TEST_TIMEOUT, HOOK_TIMEOUT]) expectTimeout("code", { file: FILE, tests: [ran(DOUBLES, "failed", message.replace("000ms", "000.3333333333333ms"))] }, DOUBLES);
    expectTimeout("code", { file: FILE, fileError: FILE_TIMEOUT.replace("10000ms", "50.5ms"), tests: [ran(DOUBLES, "skipped")] });
    // Quoted in another text, it is a failure as any other.
    for (const quote of [`AssertionError: ${around("aroundEach", "setup")}: expected 1 to be 2`, `Error: ${around("aroundEach", "setup")} Not really`]) {
      expect(problems("code", [{ file: FILE, tests: [ran(DOUBLES, "failed", quote), ran(HALVES, "failed", ASSERTION)] }]), quote).toEqual([]);
    }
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
      expectTimeout(kind, { file: FILE, fileError: FILE_TIMEOUT, tests: [ran(DOUBLES, "skipped"), ran(HALVES, "skipped")] });
      expectTimeout(kind, { file: FILE, loadError: FILE_TIMEOUT, tests: [] });
      // `afterAll`: the tests ran before the hook
      expectTimeout(kind, { file: FILE, fileError: FILE_TIMEOUT, tests: [ran(DOUBLES, "passed"), ran(HALVES, "passed")] });
    }
  });

  it("REQ-086/S-3/AC-2 a file out of time hides neither a file that cannot load nor a failing test of another file", () => {
    const late = { file: FILE, fileError: FILE_TIMEOUT, tests: [ran(DOUBLES, "skipped")] };
    const pairs = (kind: "code" | "tests", other: TestFileResult): unknown[] => problems(kind, [late, other]).map((item) => `${item.code} ${item.path ?? ""}`).sort();
    expect(pairs("code", { file: OTHER, loadError: "SyntaxError: bad", tests: [] })).toEqual([`RED_LOAD_ERROR ${OTHER}`, `RED_TEST_TIMEOUT ${FILE}`]);
    const failing = problems("tests", [late, { file: OTHER, tests: [ran(HALVES, "failed", ASSERTION)] }]);
    expect(failing.map((item) => item.code).sort()).toEqual(["RED_TEST_FAILING", "RED_TEST_TIMEOUT"]);
  });
});

/** Failures that speak of a time-out of Vitest, as Vitest 5 writes them: a label, a diff, a thrown error and a thrown text. */
const QUOTES = [
  "AssertionError: Error: Test timed out in 5000ms.: expected 1 to be 2 // Object.is equality",
  "AssertionError: expected 'TestTimeoutError: Test timed out in 5000ms.' to be 'done' // Object.is equality",
  TEST_TIMEOUT.replace("TestTimeoutError", "Error"),
  HOOK_TIMEOUT.replace("HookTimeoutError", "Error"),
  "AssertionError: expected 1 to be 2\n\n- Expected\n+ Received\n\n- 2\n+ TestTimeoutError: Test timed out in 5000ms.",
];

describe("REQ-086/S-3 red gate and a text that quotes a time-out (PR 292, R1-1)", () => {
  it("a failed test whose message quotes the time-out of Vitest is a failed test", () => {
    for (const quote of QUOTES) {
      const tests = [ran(DOUBLES, "failed", quote), ran(HALVES, "failed", ASSERTION)];
      expect(problems("code", [{ file: FILE, tests }]), quote).toEqual([]);
      expect(problems("tests", [{ file: FILE, tests }]).map((item) => item.code), quote).toEqual(["RED_TEST_FAILING", "RED_TEST_FAILING"]);
    }
  });

  it("a test that passed at a retry is not out of time, although it keeps the message of its first try", () => {
    const tests = [ran(DOUBLES, "passed", TEST_TIMEOUT), ran(HALVES, "passed")];
    expect(problems("tests", [{ file: FILE, tests }], 0)).toEqual([]);
    expect(problems("code", [{ file: FILE, tests }]).map((item) => item.code)).toEqual(["RED_NOT_FAILING", "RED_NOT_FAILING"]);
  });

  it("a file whose message only quotes the time-out of a hook is a file that failed", () => {
    for (const quote of [`${FILE_TIMEOUT}: expected 1 to be 2 // Object.is equality`, `expected '${FILE_TIMEOUT}' to be 'done'`, "Hook timed out in 10000ms."]) {
      expect(problems("code", [{ file: FILE, loadError: quote, tests: [] }]).map((item) => item.code), quote).toEqual(["RED_LOAD_ERROR"]);
      const codes = problems("tests", [{ file: FILE, fileError: quote, tests: [ran(DOUBLES, "passed"), ran(HALVES, "passed")] }]).map((item) => item.code);
      expect(codes, quote).toEqual(["TEST_FILE_FAILED"]);
    }
  });
});

describe("REQ-086/S-3 what the report says of a file (PR 292)", () => {
  const entry = (message: string, ...statuses: readonly string[]): TestFileResult =>
    fileResult({ name: `/repo/${FILE}`, status: "failed", message, assertionResults: statuses.map((status, index) => ({ title: [DOUBLES, HALVES][index] ?? "", status, failureMessages: status === "failed" ? [ASSERTION] : [] })) }, FILE);

  it("R1-6 a file whose hook ran out of time beside a test that failed is out of time, and nothing else is said", () => {
    for (const kind of ["code", "tests"] as const) expectTimeout(kind, entry(FILE_TIMEOUT, "failed", "failed"));
  });

  it("R1-4 a file that failed with no message and no failed test names what the report does not say", () => {
    const unsaid = entry("", "skipped", "skipped");
    for (const kind of ["code", "tests"] as const) {
      const found = problems(kind, [unsaid]).find((item) => item.code === (kind === "code" ? "RED_NOT_FAILING" : "TEST_FILE_FAILED"));
      expect(found?.message, kind).toContain(FILE);
      expect(found?.message, kind).toContain("the report gives no message and no cause; for example, a describe has no test, a hook inside a describe threw or ran out of time, or the worker stopped");
    }
  });
});
