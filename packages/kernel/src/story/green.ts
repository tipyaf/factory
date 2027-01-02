import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import { answerSection, factSections, findingLines, quoteData, render, ruleSections, type PromptAnswer, type PromptRunner, type PromptTemplates } from "./prompts.ts";
import type { OverrideRecord } from "../state/records.ts";
import type { Diagnosis } from "./diagnosis.ts";
import type { ClassifiedFinding } from "./review.ts";
import type { TestFileResult } from "./red.ts";
import type { DefectKind, StepName, StepRecord } from "./steps.ts";

/** One check run after a developer run: its name, whether it passed, and its output. */
export interface CheckResult {
  readonly name: string;
  readonly ok: boolean;
  readonly output: string;
  /** Why the check's command was refused; reported after the check's own problem. */
  readonly problems?: readonly Problem[];
  /** The skipped impacted tests, one line each (`skippedTestLines`); present only when there is one. */
  readonly skipped?: readonly string[];
  /** What a refusal names of a failed test run (`failedTestNames`); absent when nothing can be named. */
  readonly names?: readonly string[];
}

/** The exit code of a refused command: it says nothing about what the command was asked to check. */
export const REFUSED_EXIT = 126;

const REFUSAL_LIMIT = 2000;

/** How each text of the project that the words of the kernel hold is written: the name of a command, the path of a file. */
export interface ProjectTexts {
  readonly name: (text: string) => string;
  readonly path: (text: string) => string;
}

export type KernelWords = (project: ProjectTexts) => string;

const AS_IT_IS: ProjectTexts = { name: (text) => text, path: (text) => text };

/**
 * A problem whose message is words of the kernel then a quoted output. The words are also kept apart, in a property that no
 * record and no copy of the problem takes: the output was cut before any scan.
 */
export function quotingProblem(code: string, words: KernelWords, quoted?: string): Problem {
  const text = words(AS_IT_IS);
  return Object.defineProperty(problem(code, quoted === undefined ? text : `${text}: ${quoted}`, 1), "ownWords", { value: words });
}

/** The words of the kernel of a problem of `quotingProblem`. Pure. */
export function ownWords(item: Problem): KernelWords | undefined {
  return (item as Problem & { readonly ownWords?: KernelWords }).ownWords;
}

/** The `TEST_RUN_REFUSED` problem of a test runner's command. Pure. */
export function testRunRefused(runner: string, output: string): Problem {
  return quotingProblem("TEST_RUN_REFUSED", ({ name }) => `the ${name(runner)} test command was refused (exit ${String(REFUSED_EXIT)})`, output.trim().slice(0, REFUSAL_LIMIT));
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

/**
 * True when every impacted test file loaded and has a passed test, and each of its other tests was skipped: an older
 * test may skip itself on a machine that cannot make its case, as on a case-insensitive disk. The story's own tests
 * stay strict (`storyTestsPass`). `todo`, `pending` and a status unknown here are refused: none says that the test
 * chose not to run. A file reported as failed is refused: the report gives the tests behind a broken `beforeAll` as
 * skipped. Pure.
 */
export function impactedTestsPass(results: readonly TestFileResult[]): boolean {
  return (
    results.length > 0 &&
    results.every(
      (file) =>
        file.loadError === undefined &&
        file.fileError === undefined &&
        file.tests.some((test) => test.status === "passed") &&
        file.tests.every((test) => test.status === "passed" || test.status === "skipped"),
    )
  );
}

/** One line per skipped test, with its file and title, so that a skip is never silent. Pure. */
export function skippedTestLines(results: readonly TestFileResult[]): string[] {
  return results.flatMap(({ file, tests }) => tests.filter((test) => test.status === "skipped").map((test) => `${file}: "${test.title}" was skipped`));
}

/** The skipped impacted tests of one run of the checks. Pure. */
export function skippedOf(checks: readonly CheckResult[]): string[] {
  return checks.flatMap((check) => check.skipped ?? []);
}

/** The `skipped` field of a record, absent when no test was skipped. Pure. */
export function skippedField(skipped: readonly string[] = []): { readonly skipped?: readonly string[] } {
  return skipped.length === 0 ? {} : { skipped };
}

/** The line a command prints, then each skipped test. Pure. */
export function withSkipped(line: string, skipped: readonly string[] = []): string {
  return [line, ...skipped].join("; ");
}

/** The `DISPUTE_INVALID` problems of a dispute file check, from its `CODE message` lines. Pure. */
function disputeProblems(output: string): Problem[] {
  return output
    .split("\n")
    .map((line) => /^(DISPUTE_INVALID) (.*)$/.exec(line))
    .flatMap((match) => (match?.[1] === undefined || match[2] === undefined ? [] : [problem(match[1], match[2], 1)]));
}

/** One problem per failed check, then the problems the check holds, for the `stuck` defect. Pure. */
export function checkProblems(checks: readonly CheckResult[]): Problem[] {
  return checks
    .filter((check) => !check.ok)
    .flatMap((check) => (check.name === "dispute file" ? disputeProblems(check.output) : [problem("GREEN_CHECK_FAILED", `${check.name} fails`, 1), ...(check.problems ?? [])]));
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

/** Why a person, or the agent that drives the factory, had the developer try again after a defect. */
export interface RetryNote {
  readonly kind: string;
  readonly cause?: string;
  readonly reason: string;
  readonly diagnosis?: Diagnosis;
}

/** The steps after which the reason of an older retry has served. */
const PROGRESS: readonly StepName[] = ["red", "review_red", "green", "review_fixed", "landed"];

/** The defects whose retry says nothing to the developer: another agent's, a machine that failed, a branch that a person moved. */
const NOT_THE_DEVELOPERS: readonly (DefectKind | undefined)[] = ["red_failed", "review_red_failed", "ruling_failed", "review_failed", "infrastructure", "branch_moved"];

/**
 * The retry that the next developer run follows: the latest defect of the target since its last progress that is the
 * developer's and that a `build` override cleared before any later defect. A retry for a fault of a test, by its cause or,
 * without one, by the diagnosis, has served once a ruling accepted the dispute and the test was corrected. Pure.
 */
export function retryNote(steps: readonly StepRecord[], overrides: readonly OverrideRecord[], target: string): RetryNote | undefined {
  const own = steps.filter((record) => record.target === target);
  const defects = own.slice(own.findLastIndex((record) => PROGRESS.includes(record.step)) + 1).filter((record) => record.step === "defect");
  const corrected = own.findLast((record) => record.step === "ruling" && record.verdict === "accepted");
  for (const [index, defect] of [...defects.entries()].reverse()) {
    if (defect.kind === undefined || NOT_THE_DEVELOPERS.includes(defect.kind)) continue;
    const next = defects[index + 1]?.at;
    const cleared = overrides.findLast((record) => record.target === target && record.stage === "build" && record.at >= defect.at && (next === undefined || record.at < next));
    if (cleared === undefined) continue;
    const { cause, reason } = cleared;
    if (corrected !== undefined && own.indexOf(corrected) > own.indexOf(defect) && (cause ?? defect.diagnosis?.cause) === "test") return undefined;
    return { kind: defect.kind, reason, ...(cause === undefined ? {} : { cause }), ...(defect.diagnosis ? { diagnosis: defect.diagnosis } : {}) };
  }
  return undefined;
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
  /** The retry after a defect that this run follows. */
  readonly retry?: RetryNote;
  readonly templates: PromptTemplates;
}

function block(title: string, text: string): string {
  return `\n\n### ${title}\n\n${quoteData(title, tail(text)) || "(no output)"}`;
}

/** The prompt of a developer run (REQ-004/S-5). Pure. */
export function greenPrompt(input: GreenPromptInput): string {
  const { ruling, retry } = input;
  const diagnosis = retry?.diagnosis;
  return render(input.templates, "green", {
    target: input.target,
    "src-dir": input.srcDir,
    "test-dir": input.testDir,
    "story-path": input.storyPath,
    "story-text": input.storyText.trim(),
    rules: ruleSections(input.rules),
    facts: factSections(input.component, input.runners, input.templates),
    predicted: input.predictedFiles.length === 0 ? "(none)" : input.predictedFiles.map((path) => `- ${path}`).join("\n"),
    ruling: ruling === undefined ? "" : "yes",
    "ruling-n": String(ruling?.n ?? ""),
    "ruling-verdict": ruling?.verdict ?? "",
    "ruling-reason": quoteData("ruling", ruling?.reason ?? ""),
    answers: answerSection(input.answers, input.templates),
    "retry-kind": retry?.kind ?? "",
    "retry-cause": retry?.cause ?? "",
    "retry-reason": quoteData("retry reason", retry?.reason ?? ""),
    "retry-diagnosis": diagnosis === undefined ? "" : quoteData("diagnosis", `Cause: ${diagnosis.cause}\nSummary: ${diagnosis.summary}\nRecommendation: ${diagnosis.recommendation}`),
    findings: findingLines(input.findings ?? [], input.templates),
    failures: input.failures.map((check) => block(check.name, check.output)).join(""),
    "failing-tests": quoteData("story tests", tail(input.failingTests)) || "(no output)",
  });
}

/** The checkable rules and forbidden patterns of a stack profile. */
export interface ProfileChecks {
  readonly rules: readonly { readonly id: string; readonly check: string }[];
  readonly forbidden: readonly string[];
  /** Commands that judge the test files; they run at red only. */
  readonly testChecks: readonly { readonly id: string; readonly check: string }[];
  /** Commands run once per request, on its integration branch (REQ-022/S-2). */
  readonly requestChecks: readonly { readonly id: string; readonly check: string }[];
  /** The command that installs the dependencies in a fresh checkout (REQ-023/S-1). */
  readonly install: string | undefined;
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
  const install = record["install"];
  const command = typeof install === "object" && install !== null ? (install as Record<string, unknown>)["command"] : undefined;
  return {
    rules,
    forbidden: Array.isArray(patterns) ? patterns.filter((item): item is string => typeof item === "string") : [],
    testChecks: readCheckList(record["test_checks"]),
    requestChecks: readCheckList(record["request_checks"]),
    install: typeof command === "string" && command !== "" ? command : undefined,
  };
}

/** A file name as one word of a shell command, never read as an option. */
function shellWord(name: string): string {
  const path = name.startsWith("-") ? `./${name}` : name;
  return /^[\w@%+=:,./-]+$/.test(path) ? path : `'${path.replaceAll("'", String.raw`'\''`)}'`;
}

/** A rule check command with `{changed}` replaced by the changed files, space-separated and quoted for the shell. Pure. */
export function ruleCommand(check: string, changed: readonly string[]): string {
  return check.split("{changed}").join(changed.map(shellWord).join(" "));
}

/** One line per problem, `path:line CODE message`. Pure. */
export function problemLines(problems: readonly { readonly code: string; readonly message: string; readonly path?: string; readonly line?: number }[]): string {
  return problems.map((item) => `${item.path === undefined ? "" : `${item.path}${item.line === undefined ? "" : `:${String(item.line)}`} `}${item.code} ${item.message}`).join("\n");
}
