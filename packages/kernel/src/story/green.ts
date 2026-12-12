import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import { answerSection, factSections, findingLines, type PromptAnswer, type PromptRunner, type PromptTemplates } from "./prompts.ts";
import type { ClassifiedFinding } from "./review.ts";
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
  /** The test author's ruling on the developer's last dispute, when it is the latest dispute step (REQ-009/S-6). */
  /** The `fix` findings of the fix round. */
  readonly findings?: readonly ClassifiedFinding[];
  readonly answers?: readonly PromptAnswer[];
  readonly ruling?: { readonly n: number; readonly verdict: string; readonly reason: string };
  readonly templates: PromptTemplates;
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
  let text = lines.join("\n") + factSections(input.component, input.runners, input.templates);
  text += "\n\n## Predicted files\n\n" + (input.predictedFiles.length === 0 ? "(none)" : input.predictedFiles.map((path) => `- ${path}`).join("\n"));
  if (input.ruling !== undefined) {
    text += `\n\n## Ruling on your dispute\n\nDispute ${String(input.ruling.n)} was ${input.ruling.verdict}.\n\n${input.ruling.reason.trim()}`;
  }
  text += answerSection(input.answers, input.templates);
  if (input.findings !== undefined && input.findings.length > 0) text += "\n\n## Review findings to fix" + findingLines(input.findings, input.templates);
  const rest: string[] = [];
  if (input.failures.length === 0) {
    rest.push("", "## Failing story tests", ...block("story tests", input.failingTests));
  } else {
    rest.push("", "## The previous run failed these checks");
    for (const check of input.failures) rest.push(...block(check.name, check.output));
  }
  return text + "\n" + rest.join("\n") + "\n";
}

/** The checkable rules and forbidden patterns of a stack profile. */
export interface ProfileChecks {
  readonly rules: readonly { readonly id: string; readonly check: string }[];
  readonly forbidden: readonly string[];
  /** Commands that judge the test files; they run at red only. */
  readonly testChecks: readonly { readonly id: string; readonly check: string }[];
}

/** The id-and-check entries of a profile list; an entry without a text id and a text check is left out. Pure. */
function readCheckList(value: unknown): { id: string; check: string }[] {
  const found: { id: string; check: string }[] = [];
  for (const item of Array.isArray(value) ? (value as unknown[]) : []) {
    const entry = typeof item === "object" && item !== null ? (item as Record<string, unknown>) : {};
    if (typeof entry["id"] === "string" && typeof entry["check"] === "string") found.push({ id: entry["id"], check: entry["check"] });
  }
  return found;
}

/** One `RED_TEST_CHECK` per failed test check: `<id> fails: <first non-empty line of its output>`. Pure. */
export function testCheckProblems(results: readonly { readonly id: string; readonly code: number; readonly output: string }[]): Problem[] {
  return results
    .filter((result) => result.code !== 0)
    .map((result) => problem("RED_TEST_CHECK", `${result.id} fails: ${result.output.split("\n").find((line) => line.trim() !== "")?.trim() ?? ""}`, 1));
}

/** Reads the checkable rules and forbidden patterns of a stack profile text; anything else is left out. Pure. */
export function readProfileChecks(data: unknown): ProfileChecks {
  const record = typeof data === "object" && data !== null ? (data as Record<string, unknown>) : {};
  const rules = readCheckList(record["rules"]);
  const patterns = record["forbidden_patterns"];
  return { rules, forbidden: Array.isArray(patterns) ? patterns.filter((item): item is string => typeof item === "string") : [], testChecks: readCheckList(record["test_checks"]) };
}

/** A rule check command with `{changed}` replaced by the changed files, space-separated. Pure. */
export function ruleCommand(check: string, changed: readonly string[]): string {
  return check.split("{changed}").join(changed.join(" "));
}

/** One line per problem, `path:line CODE message`. Pure. */
export function problemLines(problems: readonly { readonly code: string; readonly message: string; readonly path?: string; readonly line?: number }[]): string {
  return problems.map((item) => `${item.path === undefined ? "" : `${item.path}${item.line === undefined ? "" : `:${String(item.line)}`} `}${item.code} ${item.message}`).join("\n");
}
