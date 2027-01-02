import { stripVTControlCharacters } from "node:util";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import { quotingProblem, tail, type KernelWords } from "./green.ts";
import type { TestFileResult } from "./red.ts";

/** One runner's command: its exit code, its text and the files its report lists, relative to the worktree. */
export interface RunnerRun {
  readonly name: string;
  readonly code: number;
  readonly output: string;
  /** Undefined when the runner wrote no report or a report without `testResults`. */
  readonly files: readonly string[] | undefined;
}

export interface TestRun {
  readonly files: readonly string[];
  readonly results: readonly TestFileResult[];
  readonly runs: readonly RunnerRun[];
  /** True for the impacted test files: the project may leave one out of its runners. */
  readonly impacted: boolean;
}

const END_LIMIT = 5000;

function end(output: string): string {
  return tail(output, END_LIMIT).trim();
}

/** The runner's command without its own `coverage.enabled` setting: vitest refuses the option twice, and the kernel adds its own. Pure. */
export function withoutCoverageSetting(command: string): string {
  return command.replace(/\s--coverage\.enabled(?:(?:=|\s+)(?:true|false))?(?=\s|$)/g, "");
}

function failedFiles(results: readonly TestFileResult[]): Problem[] {
  return results.flatMap(({ file, fileError }) =>
    fileError === undefined
      ? []
      : [{ ...problem("TEST_FILE_FAILED", `${file} is reported as failed although none of its tests failed: ${fileError.split("\n")[0] ?? ""}`, 1), path: file }],
  );
}

function failedRuns(results: readonly TestFileResult[], runs: readonly RunnerRun[]): Problem[] {
  const explains = (result: TestFileResult): boolean => result.loadError !== undefined || result.fileError !== undefined || result.tests.some((test) => test.status === "failed");
  const explained = new Set(results.filter(explains).map((result) => result.file));
  return runs
    .filter((run) => run.code !== 0 && run.files !== undefined && run.files.length > 0 && !run.files.some((file) => explained.has(file)))
    .map((run) => quotingProblem("TEST_RUN_FAILED", ({ name }) => `the ${name(run.name)} test command ended with exit code ${String(run.code)} although no test failed, an error outside the tests`, end(run.output)));
}

/** Whether the runner says that no file of its own matches: the text vitest prints then, and never after an error of its own (REQ-064/S-1). */
function matchedNoFile(output: string): boolean {
  return /^No test files found, exiting with code \d+$/m.test(stripVTControlCharacters(output));
}

/** Whether a runner ended badly before it could say which files it ran: no report, or an empty one that it does not explain. */
function crashed(run: RunnerRun): boolean {
  return run.code !== 0 && (run.files === undefined || (run.files.length === 0 && !matchedNoFile(run.output)));
}

function missingResults({ files, results, runs, impacted }: TestRun): Problem[] {
  const answered = new Set(results.map((result) => result.file));
  const missing = files.filter((file) => !answered.has(file));
  const [first] = missing;
  if (first === undefined) return [];
  if (!impacted) return missing.map((file) => Object.assign(quotingProblem("TEST_FILE_NO_RESULT", ({ path }) => `${path(file)} has no result in the report of any test command`), { path: file }));
  const broken = runs.find(crashed);
  if (broken === undefined) return [];
  const report = broken.files === undefined ? "no report" : "an empty report";
  const words: KernelWords = ({ name, path }) =>
    `${String(missing.length)} impacted test files have no result, first ${path(first)}: the ${name(broken.name)} test command ended with exit code ${String(broken.code)} and wrote ${report}`;
  return [Object.assign(quotingProblem("TEST_FILE_NO_RESULT", words, end(broken.output)), { path: first })];
}

/** What a test run hides behind its test statuses (REQ-064/S-1). Pure. */
export function testRunProblems(run: TestRun): Problem[] {
  return [...failedFiles(run.results), ...failedRuns(run.results, run.runs), ...missingResults(run)];
}
