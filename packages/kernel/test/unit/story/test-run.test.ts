import { describe, expect, it } from "vitest";
import type { Problem } from "../../../src/spec/read.ts";
import { testRunProblems, type RunnerRun } from "../../../src/story/test-run.ts";

const A = "packages/kernel/test/unit/a.test.ts";
const B = "packages/kernel/test/unit/b.test.ts";
const PASSED = [{ title: "REQ-010/S-1/AC-1 doubles", status: "passed" }];
const FAILED = [{ title: "REQ-010/S-1/AC-2 halves", status: "failed" }];
const PASSED_A = { file: A, tests: PASSED };
const PASSED_B = { file: B, tests: PASSED };
const GOOD_RUN: RunnerRun = { name: "unit", code: 0, output: "all passed\n", files: [A] };
const ENDED_BADLY: RunnerRun = { name: "unit", code: 1, output: "\nError: late rejection\n\n", files: [A] };
/** What vitest prints, with this code and an empty report, when no file matches. */
const NO_MATCH_LINE = "No test files found, exiting with code 1";
const NO_MATCH: RunnerRun = { name: "integration", code: 1, output: `\n${NO_MATCH_LINE}\n\nfilter: a.test.ts\n`, files: [] };
const NO_REPORT: RunnerRun = { name: "integration", code: 1, output: "\nMISSING DEPENDENCY\n", files: undefined };

function brief(problems: readonly Problem[]): string[] {
  return problems.map((item) => `${item.code} ${item.message}${item.path === undefined ? "" : ` @${item.path}`}`);
}

function runFailed(end: string): string {
  return `TEST_RUN_FAILED the unit test command ended with exit code 1 although no test failed, an error outside the tests: ${end}`;
}

describe("REQ-064/S-1 the verdict on a test run", () => {
  it("REQ-064/S-1/AC-1 a file reported failed and a file with no result are refused, in order, and a good run is not", () => {
    expect(testRunProblems({ files: [A], results: [PASSED_A], runs: [GOOD_RUN], impacted: false })).toEqual([]);

    const fileFailed = { ...PASSED_A, fileError: "Error: teardown broke\n    at a.test.ts:3" };
    const failedLine = `TEST_FILE_FAILED ${A} is reported as failed although none of its tests failed: Error: teardown broke @${A}`;
    const noResultLine = `TEST_FILE_NO_RESULT ${B} has no result in the report of any test command @${B}`;
    expect(brief(testRunProblems({ files: [A], results: [fileFailed], runs: [GOOD_RUN], impacted: false }))).toEqual([failedLine]);
    expect(brief(testRunProblems({ files: [A, B], results: [PASSED_A], runs: [GOOD_RUN], impacted: false }))).toEqual([noResultLine]);

    const other: RunnerRun = { ...ENDED_BADLY, files: ["packages/kernel/test/unit/c.test.ts"] };
    expect(brief(testRunProblems({ files: [A, B], results: [fileFailed], runs: [other], impacted: false }))).toEqual([failedLine, runFailed("Error: late rejection"), noResultLine]);
  });

  it("REQ-064/S-1/AC-1 a command that fails over passed files is refused, unless one of its own files explains the failure", () => {
    expect(brief(testRunProblems({ files: [A], results: [PASSED_A], runs: [ENDED_BADLY], impacted: false }))).toEqual([runFailed("Error: late rejection")]);

    const explained = [
      { file: B, tests: FAILED },
      { file: B, loadError: "SyntaxError: bad", tests: [] },
      { file: B, fileError: "Error: teardown broke", tests: PASSED },
    ];
    for (const result of explained) {
      const input = { files: [A, B], results: [PASSED_A, result], impacted: false };
      const codes = (run: RunnerRun): string[] => testRunProblems({ ...input, runs: [run] }).map((item: Problem) => item.code);
      expect(codes({ ...ENDED_BADLY, files: [A, B] }), JSON.stringify(result)).not.toContain("TEST_RUN_FAILED");
      // the failure of a file of another runner explains nothing
      expect(codes(ENDED_BADLY), JSON.stringify(result)).toContain("TEST_RUN_FAILED");
    }
  });

  it("REQ-064/S-1/AC-1 the problem of a command keeps the last 5,000 characters of its output", () => {
    const kept = "x".repeat(4999);
    const long: RunnerRun = { ...ENDED_BADLY, output: `lost${kept}\n` };
    expect(brief(testRunProblems({ files: [A], results: [PASSED_A], runs: [long], impacted: false }))).toEqual([runFailed(`[… 4 characters cut]\n${kept}`)]);
    const whole: RunnerRun = { ...ENDED_BADLY, output: `y${kept}` };
    expect(brief(testRunProblems({ files: [A], results: [PASSED_A], runs: [whole], impacted: false }))).toEqual([runFailed(`y${kept}`)]);
  });

  it("REQ-064/S-1/AC-2 a run that lists no file is accepted when every file has a result or no run hides an impacted file", () => {
    for (const impacted of [false, true]) {
      for (const run of [NO_MATCH, NO_REPORT]) {
        expect(testRunProblems({ files: [A, B], results: [PASSED_A, PASSED_B], runs: [{ ...GOOD_RUN, files: [A, B] }, run], impacted })).toEqual([]);
      }
    }
    const silent: RunnerRun = { ...NO_REPORT, code: 0 };
    expect(testRunProblems({ files: [A, B], results: [PASSED_A], runs: [GOOD_RUN, silent], impacted: true })).toEqual([]);
    const failing: RunnerRun = { ...ENDED_BADLY, files: [A] };
    expect(testRunProblems({ files: [A, B], results: [{ file: A, tests: FAILED }], runs: [failing, NO_MATCH], impacted: true })).toEqual([]);
  });

  it("REQ-064/S-1/AC-2 impacted files with no result beside a command that wrote no report give one problem", () => {
    const later: RunnerRun = { ...NO_REPORT, name: "later", output: "another end" };
    const silent: RunnerRun = { ...NO_REPORT, name: "silent", code: 0 };
    const problems = testRunProblems({ files: [A, B], results: [], runs: [NO_MATCH, silent, NO_REPORT, later], impacted: true });
    expect(brief(problems)).toEqual([
      `TEST_FILE_NO_RESULT 2 impacted test files have no result, first ${A}: the integration test command ended with exit code 1 and wrote no report: MISSING DEPENDENCY @${A}`,
    ]);
  });

  it("REQ-064/S-1/AC-2 an empty report hides an impacted file, unless the command says that no file matches or ends well", () => {
    const judge = (run: Partial<RunnerRun>): string[] => brief(testRunProblems({ files: [A, B], results: [PASSED_A], runs: [GOOD_RUN, { ...NO_MATCH, ...run }], impacted: true }));
    const refused = (text: string): string[] => [
      `TEST_FILE_NO_RESULT 1 impacted test files have no result, first ${B}: the integration test command ended with exit code 1 and wrote an empty report: ${text} @${B}`,
    ];
    expect(judge({ output: "\nUnhandled Error\nError: the set-up broke\n" })).toEqual(refused("Unhandled Error\nError: the set-up broke"));
    expect(judge({ output: `Error: ${NO_MATCH_LINE}` })).toEqual(refused(`Error: ${NO_MATCH_LINE}`));
    expect(judge({ output: "No test files found" })).toEqual(refused("No test files found"));

    expect(judge({})).toEqual([]);
    expect(judge({ output: `\n\u001b[31m${NO_MATCH_LINE}\u001b[39m\n` })).toEqual([]);
    expect(judge({ code: 0, output: "Error: the set-up broke" })).toEqual([]);
  });
});
