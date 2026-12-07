import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import { factSections, type PromptRunner } from "./prompts.ts";
import type { TestFileResult } from "./red.ts";

/** One check run after a developer run: its name, whether it passed, and its output. */
export interface CheckResult {
  readonly name: string;
  readonly ok: boolean;
  readonly output: string;
}

/** Keeps the end of a long output, where runners print their failures and summary. */
const OUTPUT_LIMIT = 12_000;

export function tail(text: string, limit = OUTPUT_LIMIT): string {
  return text.length <= limit ? text : `[… ${String(text.length - limit)} characters cut]\n${text.slice(-limit)}`;
}

/** True when every story test file loaded and every test in it passed. Pure. */
export function storyTestsPass(results: readonly TestFileResult[]): boolean {
  return results.length > 0 && results.every((file) => file.loadError === undefined && file.tests.length > 0 && file.tests.every((test) => test.status === "passed"));
}

/** One problem per failed check, for the `stuck` defect. Pure. */
export function checkProblems(checks: readonly CheckResult[]): Problem[] {
  return checks.filter((check) => !check.ok).map((check) => problem("GREEN_CHECK_FAILED", `${check.name} fails`, 1));
}

/**
 * The paths a developer run may write (REQ-006/S-5): the component's `src/` folder, then each predicted file
 * under neither `src/` nor `test/`, once, in order. A predicted test file never becomes writable (TST-002). Pure.
 */
export function greenWritablePaths(componentPath: string, predictedFiles: readonly string[]): string[] {
  const inside = [`${componentPath}/src/`, `${componentPath}/test/`];
  const outside = predictedFiles.filter((path) => !inside.some((prefix) => path.startsWith(prefix)));
  return [`${componentPath}/src/**`, ...new Set(outside)];
}

export interface GreenPromptInput {
  readonly target: string;
  readonly storyPath: string;
  readonly storyText: string;
  readonly rules: readonly { readonly id: string; readonly text: string }[];
  readonly srcDir: string;
  readonly testDir: string;
  readonly predictedFiles: readonly string[];
  /** Output of the story tests before any code, for the first run. */
  readonly failingTests: string;
  /** Failed checks of the previous run; empty on the first run. */
  readonly failures: readonly CheckResult[];
  readonly component?: string;
  readonly runners?: readonly PromptRunner[];
}

function block(title: string, text: string): string[] {
  return ["", `### ${title}`, "", "```text", tail(text).trimEnd(), "```"];
}

/** The prompt of a developer run (REQ-004/S-5). Pure. */
export function greenPrompt(input: GreenPromptInput): string {
  const lines = [
    `Make the failing tests of story ${input.target} pass. You may change files under ${input.srcDir}/; the predicted files outside it may also be changed; the tests under ${input.testDir}/ are read-only.`,
    "",
    `## Story (${input.storyPath})`,
    "",
    input.storyText.trim(),
    "",
    "## Rules",
  ];
  for (const rule of input.rules) lines.push("", `### ${rule.id}`, "", rule.text.trim());
  lines.push(...factSections(input.component, input.runners));
  lines.push("", "## Predicted files", "", ...(input.predictedFiles.length === 0 ? ["(none)"] : input.predictedFiles.map((path) => `- ${path}`)));
  if (input.failures.length === 0) {
    lines.push("", "## Failing story tests", ...block("story tests", input.failingTests));
  } else {
    lines.push("", "## The previous run failed these checks");
    for (const check of input.failures) lines.push(...block(check.name, check.output));
  }
  return lines.join("\n") + "\n";
}
