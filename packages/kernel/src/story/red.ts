import { dirname, isAbsolute, join, normalize, relative } from "node:path";
import { testTitles } from "../check/coverage.ts";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import type { StoryKind } from "../spec/story.ts";
import { testRunProblems, type RunnerRun } from "./test-run.ts";

/** One story test file after a run of the story's tests. Paths are relative to the worktree. */
export interface TestFileResult {
  readonly file: string;
  /** Set when the file could not load: the runner's message. */
  readonly loadError?: string;
  /** Set when the report gives the file as failed although none of its tests failed. */
  readonly fileError?: string;
  /** Set when a hook of the file ran out of time and neither field above holds the message. */
  readonly fileTimeout?: string;
  readonly tests: readonly { readonly title: string; readonly status: string; readonly failureMessages?: readonly string[] }[];
}

export interface RedCheck {
  /** `tests` for a test-only story: its tests must pass; default `code`. */
  readonly kind?: StoryKind;
  /** Files changed in the worktree since the story branch's last commit. */
  readonly changed: readonly string[];
  /** The component's test folder, for example `packages/kernel/test`. */
  readonly testDir: string;
  /** Full AC IDs of the story. */
  readonly criteria: readonly string[];
  /** Text of each story test file, by path. */
  readonly sources: Readonly<Record<string, string>>;
  readonly results: readonly TestFileResult[];
  readonly predictedFiles: readonly string[];
  /** Most tests that may name one AC (ADR-0012); no budget check when absent. */
  readonly budget?: number;
  /** The test files given to the runners, relative to the worktree, the runners whose report could not be read and the others. */
  readonly testRun?: { readonly files: readonly string[]; readonly unreadable: readonly string[]; readonly runs?: readonly RunnerRun[] };
}

/**
 * The error that Vitest 5 raises for a test, or a hook of it, that exceeds its time limit: the message starts with the
 * class of the error. An assertion, a label or a thrown error that quotes the text starts with another class. Only the
 * error of `aroundEach` has no class of its own, so its whole sentence must be there. A limit can be a fraction.
 */
const TEST_TIMEOUT = /^(?:(?:TestTimeoutError: Test|HookTimeoutError: Hook) timed out in \d+(?:\.\d+)?ms|Error: The (?:setup|teardown) phase of "aroundEach" hook timed out after \d+(?:\.\d+)?ms\.(?:\n|$))/;

/** The whole message that Vitest gives a file whose hook exceeded its time limit: it has no class, so nothing may stand around it. */
const FILE_TIMEOUT = /^(?:Hook timed out in \d+(?:\.\d+)?ms[^\n]*\.\nIf this is a long-running hook, pass a timeout value as the last argument or configure it globally with "hookTimeout"|The (?:setup|teardown) phase of "aroundAll" hook timed out after \d+(?:\.\d+)?ms)\.$/;

/** Whether a file's own message says that it ran out of time (REQ-086/S-3). Pure. */
export function fileRanOutOfTime(result: Pick<TestFileResult, "loadError" | "fileError" | "fileTimeout">): boolean {
  return [result.loadError, result.fileError, result.fileTimeout].some((message) => message !== undefined && FILE_TIMEOUT.test(message));
}

function testRanOutOfTime(test: TestFileResult["tests"][number]): boolean {
  // A test that passed at a retry keeps the message of its first try.
  return test.status === "failed" && test.failureMessages?.some((message) => TEST_TIMEOUT.test(message)) === true;
}

/** Whether the gate is worth a second run before any agent run: time-outs are its only problems (REQ-086/S-3). Pure. */
export function onlyTimeouts(problems: readonly Problem[]): boolean {
  return problems.length > 0 && problems.every((item) => item.code === "RED_TEST_TIMEOUT");
}

function timeoutProblem(file: string, what: string): Problem {
  return { ...problem("RED_TEST_TIMEOUT", `${what} ran out of time: it counts neither as failing nor as passing`, 1), path: file };
}

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
}

export function isUnder(path: string, folder: string): boolean {
  return path.startsWith(`${folder}/`);
}

/** True when a test title in `source` starts with the full AC ID. */
export function namesCriterion(source: string, criterion: string): boolean {
  if (new RegExp(`\\b(?:it|test)\\s*\\(\\s*["'\`]${escape(criterion)}(?!\\d)`).test(source)) return true;
  return testTitles(source).some((title) => titleNamesCriterion(title, criterion));
}

/** True when a test's own title starts with the full AC ID. */
export function titleNamesCriterion(title: string, criterion: string): boolean {
  return title.startsWith(criterion) && !/^\d/.test(title.slice(criterion.length));
}

/** Files the story's tests run: the naming files and the changed test files under `testDir`, sorted, without duplicates. Pure. */
export function storyTestFiles(input: { readonly naming: readonly string[]; readonly changed: readonly string[]; readonly testDir: string }): string[] {
  const changed = input.changed.filter((path) => isUnder(path, input.testDir) && path.endsWith(".test.ts"));
  return [...new Set([...input.naming, ...changed])].sort();
}

/** The worktree path of a module the load error says is missing, if that is the error. */
export function missingModule(message: string, file: string): string | undefined {
  const spec = /^Cannot find module '([^']+)'/.exec(message)?.[1];
  if (spec === undefined || !spec.startsWith(".")) return undefined;
  return normalize(join(dirname(file), spec));
}

/** Why the run says nothing about the story's tests; undefined when it does, or when no test file was run. */
function noResult(check: RedCheck): string | undefined {
  if (check.testRun === undefined || check.testRun.files.length === 0) return undefined;
  const { files, unreadable } = check.testRun;
  const answered = new Set(check.results.filter((result) => check.kind !== "tests" || result.loadError !== undefined || result.tests.length > 0).map((result) => result.file));
  const missing = files.filter((file) => !answered.has(file));
  if (missing.length > 0) return `the run gave no result for the story's test files: ${missing.join(", ")}`;
  return unreadable.length > 0 ? `the report of the test command cannot be read: ${unreadable.join(", ")}` : undefined;
}

/** Problems of the red gate (REQ-004/S-3); empty when the red is good. Pure. */
export function checkRed(check: RedCheck): Problem[] {
  const problems: Problem[] = [];
  const testsOnly = check.kind === "tests";
  const srcDir = `${dirname(check.testDir)}/src`;
  for (const file of check.changed) {
    if (isUnder(file, check.testDir)) continue;
    if (testsOnly && !isUnder(file, srcDir) && check.predictedFiles.includes(file)) continue;
    problems.push({ ...problem("RED_TOUCHED_CODE", `${file} is outside ${check.testDir}/`, 1), path: file });
  }
  const sources = Object.values(check.sources);
  for (const criterion of check.criteria) {
    if (!sources.some((source) => namesCriterion(source, criterion))) {
      problems.push(problem("RED_AC_UNCOVERED", `${criterion} is named by no test title`, 1));
    }
  }
  if (check.budget !== undefined) {
    const titles = sources.flatMap((source) => testTitles(source));
    for (const criterion of check.criteria) {
      const count = titles.filter((title) => titleNamesCriterion(title, criterion)).length;
      if (count > check.budget) {
        problems.push(problem("RED_OVER_BUDGET", `${criterion} is named by ${String(count)} test titles, over the budget of ${String(check.budget)}`, 1));
      }
    }
  }
  const silent = noResult(check);
  if (silent !== undefined) problems.push(problem("RED_NO_RESULT", silent, 1));
  if (testsOnly && check.testRun !== undefined) {
    const { files, runs = [] } = check.testRun;
    const late = new Set(check.results.filter(fileRanOutOfTime).map((result) => result.file));
    // RED_NO_RESULT already covers a file with no result, RED_TEST_TIMEOUT a file that ran out of time
    problems.push(
      ...testRunProblems({ files, results: check.results, runs, impacted: false }).filter(
        (item) => item.code !== "TEST_FILE_NO_RESULT" && !(item.code === "TEST_FILE_FAILED" && item.path !== undefined && late.has(item.path)),
      ),
    );
  }
  let failing = 0;
  for (const result of check.results) {
    if (fileRanOutOfTime(result)) {
      problems.push(timeoutProblem(result.file, result.file));
      continue;
    }
    if (result.loadError !== undefined) {
      const missing = missingModule(result.loadError, result.file);
      if (!testsOnly && missing !== undefined && check.predictedFiles.includes(missing)) {
        failing += 1;
        continue;
      }
      const first = result.loadError.split("\n")[0] ?? "";
      problems.push({ ...problem("RED_LOAD_ERROR", `${result.file} cannot load: ${first}`, 1), path: result.file });
      continue;
    }
    for (const test of result.tests) {
      const judged = testsOnly || check.criteria.some((criterion) => titleNamesCriterion(test.title, criterion));
      if (judged && testRanOutOfTime(test)) {
        problems.push(timeoutProblem(result.file, `${result.file}: "${test.title}"`));
        continue;
      }
      if (testsOnly) {
        if (test.status !== "passed") problems.push({ ...problem("RED_TEST_FAILING", `${result.file}: "${test.title}" does not pass on the current code (${test.status})`, 1), path: result.file });
        continue;
      }
      if (!judged) continue;
      if (test.status === "failed") failing += 1;
      if (test.status === "passed") {
        problems.push({ ...problem("RED_NOT_FAILING", `${result.file}: "${test.title}" passes before any code is written`, 1), path: result.file });
      }
    }
  }
  if (!testsOnly && silent === undefined && failing === 0 && check.results.length > 0 && !problems.some((item) => item.code === "RED_NOT_FAILING" || item.code === "RED_LOAD_ERROR" || item.code === "RED_TEST_TIMEOUT")) {
    const files = check.results.flatMap(({ file, fileError }) => (fileError === undefined ? [] : [`; ${file} failed: ${fileError.split("\n")[0] ?? ""}`]));
    problems.push(problem("RED_NOT_FAILING", `no story test fails${files.join("")}`, 1));
  }
  return problems;
}

/** The rules that judge types: the message of another rule can quote the texts below. A project that gives the plugin another name gets these messages as problems. */
const TYPE_RULES = "@typescript-eslint/";

/** One linter message, its file relative to the worktree. */
export interface LintMessage {
  readonly file: string;
  readonly line: number;
  readonly rule: string;
  readonly message: string;
  /** Only an error always fails the linter; a message with no known severity counts as one. */
  readonly severity: "error" | "warning";
}

interface EslintFileReport {
  readonly filePath?: unknown;
  readonly messages?: readonly { readonly line?: unknown; readonly ruleId?: unknown; readonly message?: unknown; readonly severity?: unknown }[];
}

/** The messages of an ESLint JSON report, files made relative to `root`; undefined when the text is not such a report. Pure. */
export function parseEslintReport(text: string, root: string): LintMessage[] | undefined {
  let report: unknown;
  try {
    report = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!Array.isArray(report)) return undefined;
  const messages: LintMessage[] = [];
  for (const file of report as readonly EslintFileReport[]) {
    if (typeof file.filePath !== "string") continue;
    const path = isAbsolute(file.filePath) ? relative(root, file.filePath) : file.filePath;
    for (const item of file.messages ?? []) {
      messages.push({
        file: path,
        line: typeof item.line === "number" ? item.line : 0,
        rule: typeof item.ruleId === "string" ? item.ruleId : "eslint",
        message: typeof item.message === "string" ? item.message : "",
        severity: item.severity === 1 ? "warning" : "error",
      });
    }
  }
  return messages;
}

/**
 * Messages about a type that cannot be resolved yet: a red test imports a file or an export the story predicts and the
 * developer has not written. They go away with the code, so the red gate leaves them out.
 */
const UNRESOLVED_TYPE = /error typed|could not be resolved|cannot be resolved/;

/** In a test file that imports a missing file, values from it are `any` until the code exists. */
const ANY_TYPE = /`any`/;

const DYNAMIC_IMPORT = /\bimport\(\s*["'](\.{1,2}\/[^"']+)["']\s*\)/g;

const RELATIVE_IMPORT = /^\s*(?:import|export)\s[^;]*?\bfrom\s*["'](\.{1,2}\/[^"']+)["']|^\s*import\s*["'](\.{1,2}\/[^"']+)["']/gm;

/** Worktree paths of the relative modules a source imports or re-exports at the start of a line, or loads with `import("…")`. Pure. */
export function relativeImports(file: string, source: string): string[] {
  const named = [...source.matchAll(RELATIVE_IMPORT)].map((match) => match[1] ?? match[2] ?? "");
  const dynamic = [...source.matchAll(DYNAMIC_IMPORT)].map((match) => match[1] ?? "");
  return [...named, ...dynamic].map((path) => normalize(join(dirname(file), path)));
}

/**
 * Problems of the linter on the story's test files at red (hotfix after REQ-008/S-3, S-7); empty when they are clean.
 * `missing` lists the test files that import a file that does not exist yet: their `any` messages are left out too. Pure.
 */
export function redLintProblems(messages: readonly LintMessage[], testDir: string, missing: readonly string[]): Problem[] {
  return messages
    .filter((item) => isUnder(item.file, testDir) && !(item.rule.startsWith(TYPE_RULES) && UNRESOLVED_TYPE.test(item.message)))
    .filter((item) => !(missing.includes(item.file) && item.rule.startsWith(TYPE_RULES) && (ANY_TYPE.test(item.message) || item.rule.startsWith(`${TYPE_RULES}no-unsafe-`))))
    .map((item) => ({ ...problem("RED_LINT", `${item.file}:${String(item.line)} ${item.rule}: ${item.message}`, 1), path: item.file }));
}
