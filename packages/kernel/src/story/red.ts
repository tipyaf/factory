import { dirname, join, normalize } from "node:path";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";

/** One story test file after a run of the story's tests. Paths are relative to the worktree. */
export interface TestFileResult {
  readonly file: string;
  /** Set when the file could not load: the runner's message. */
  readonly loadError?: string;
  readonly tests: readonly { readonly title: string; readonly status: string }[];
}

export interface RedCheck {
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
}

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
}

export function isUnder(path: string, folder: string): boolean {
  return path.startsWith(`${folder}/`);
}

/** True when a test title in `source` starts with the full AC ID. */
export function namesCriterion(source: string, criterion: string): boolean {
  return new RegExp(`\\b(?:it|test)\\s*\\(\\s*["'\`]${escape(criterion)}(?!\\d)`).test(source);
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
  const spec = /Cannot find module '([^']+)'/.exec(message)?.[1];
  if (spec === undefined || !spec.startsWith(".")) return undefined;
  return normalize(join(dirname(file), spec));
}

/** Problems of the red gate (REQ-004/S-3); empty when the red is good. Pure. */
export function checkRed(check: RedCheck): Problem[] {
  const problems: Problem[] = [];
  for (const file of check.changed) {
    if (!isUnder(file, check.testDir)) problems.push({ ...problem("RED_TOUCHED_CODE", `${file} is outside ${check.testDir}/`, 1), path: file });
  }
  const sources = Object.values(check.sources);
  for (const criterion of check.criteria) {
    if (!sources.some((source) => namesCriterion(source, criterion))) {
      problems.push(problem("RED_AC_UNCOVERED", `${criterion} is named by no test title`, 1));
    }
  }
  let failing = 0;
  for (const result of check.results) {
    if (result.loadError !== undefined) {
      const missing = missingModule(result.loadError, result.file);
      if (missing !== undefined && check.predictedFiles.includes(missing)) {
        failing += 1;
        continue;
      }
      const first = result.loadError.split("\n")[0] ?? "";
      problems.push({ ...problem("RED_LOAD_ERROR", `${result.file} cannot load: ${first}`, 1), path: result.file });
      continue;
    }
    for (const test of result.tests) {
      if (!check.criteria.some((criterion) => titleNamesCriterion(test.title, criterion))) continue;
      if (test.status === "failed") failing += 1;
      if (test.status === "passed") {
        problems.push({ ...problem("RED_NOT_FAILING", `${result.file}: "${test.title}" passes before any code is written`, 1), path: result.file });
      }
    }
  }
  if (failing === 0 && check.results.length > 0 && !problems.some((item) => item.code === "RED_NOT_FAILING" || item.code === "RED_LOAD_ERROR")) {
    problems.push(problem("RED_NOT_FAILING", "no story test fails", 1));
  }
  return problems;
}
