import { parse, YAMLParseError } from "yaml";
import { testTitles } from "../check/coverage.ts";
import { isHostTest } from "./host-tests.ts";
import { impactedTests } from "./impacted.ts";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import { isUnder, type LintMessage } from "./red.ts";
import type { StepRecord } from "./steps.ts";

export interface Dispute {
  readonly test: string;
  readonly title: string;
  readonly criterion: string;
  readonly claim: string;
  readonly evidence: string;
}

export interface DisputeRead {
  readonly dispute?: Dispute;
  readonly problems: readonly Problem[];
}

export type Verdict = "accepted" | "rejected";

export interface Ruling {
  readonly verdict: Verdict;
  readonly reason: string;
}

export interface RulingRead {
  readonly ruling?: Ruling;
  readonly problems: readonly Problem[];
}

const AC_ID_THEN_TEXT = /^(REQ-\d+\/S-\d+\/AC-\d+)(?:$|[\s:,;.\-—(])/;

/** The AC ID a criterion value starts with, when the ID is followed by the end or a separator. Pure. */
function criterionId(value: string): string | undefined {
  return AC_ID_THEN_TEXT.exec(value)?.[1];
}

/** The problem of a text the YAML parser refuses, with the line and column of the error; undefined when it parses. Pure. */
function yamlProblem(text: string, code: string): Problem | undefined {
  try {
    parse(text);
    return undefined;
  } catch (error) {
    if (!(error instanceof YAMLParseError)) return undefined;
    const at = error.linePos?.[0];
    const first = error.message.split("\n")[0] ?? "";
    return problem(code, `the file is not valid YAML at line ${String(at?.line ?? 1)}, column ${String(at?.col ?? 1)}: ${first}`, 1);
  }
}

function isText(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}

/** Checks an agent output file against its keys; returns the values and the problems. Pure. */
export function readKeys(
  text: string,
  code: string,
  keys: readonly string[],
  check: (key: string, value: string) => string | undefined,
): { values?: Record<string, string>; problems: Problem[] } {
  let data: unknown;
  try {
    data = parse(text);
  } catch {
    data = undefined;
  }
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    return { problems: [problem(code, "the file is not a YAML mapping", 1)] };
  }
  const map = data as Record<string, unknown>;
  const problems: Problem[] = [];
  if (map["format"] !== 1) problems.push(problem(code, "`format` must be 1", 1));
  const values: Record<string, string> = {};
  for (const key of keys) {
    const value = map[key];
    if (!Object.hasOwn(map, key)) {
      problems.push(problem(code, `missing key \`${key}\``, 1));
    } else if (!isText(value)) {
      problems.push(problem(code, `\`${key}\` must be a non-empty text`, 1));
    } else {
      const reason = check(key, value);
      if (reason === undefined) values[key] = value;
      else problems.push(problem(code, `\`${key}\` ${reason}`, 1));
    }
  }
  for (const key of Object.keys(map)) {
    if (key !== "format" && !keys.includes(key)) problems.push(problem(code, `unknown key \`${key}\``, 1));
  }
  return problems.length > 0 ? { problems } : { values, problems };
}

/** Reads the text of `.fx/dispute.yaml`: the dispute or its problems. Pure. */
export function readDispute(text: string): DisputeRead {
  const keys = ["test", "title", "criterion", "claim", "evidence"];
  const refused = yamlProblem(text, "DISPUTE_INVALID");
  if (refused !== undefined) return { problems: [refused] };
  const { values, problems } = readKeys(text, "DISPUTE_INVALID", keys, (key, value) =>
    key === "criterion" && criterionId(value) === undefined ? "must be a full AC ID (REQ-<n>/S-<n>/AC-<n>)" : undefined,
  );
  if (values === undefined) return { problems };
  return {
    dispute: {
      test: values["test"] ?? "",
      title: values["title"] ?? "",
      criterion: criterionId(values["criterion"] ?? "") ?? "",
      claim: values["claim"] ?? "",
      evidence: values["evidence"] ?? "",
    },
    problems,
  };
}

/** Reads the text of a ruling file: the ruling or its problems. Pure. */
export function readRuling(text: string): RulingRead {
  const { values, problems } = readKeys(text, "RULING_INVALID", ["verdict", "reason"], (key, value) =>
    key === "verdict" && value !== "accepted" && value !== "rejected" ? "must be `accepted` or `rejected`" : undefined,
  );
  if (values === undefined) return { problems };
  return {
    ruling: { verdict: values["verdict"] === "accepted" ? "accepted" : "rejected", reason: values["reason"] ?? "" },
    problems,
  };
}

export type DisputePlan = { readonly action: "record"; readonly n: number } | { readonly action: "limit" };

/** Number the next dispute of the target, or stop at the limit (ADR-0011). Pure. */
export function planDispute(records: readonly StepRecord[], target: string, max: number): DisputePlan {
  const k = records.filter((record) => record.target === target && record.step === "dispute").length;
  return k < max ? { action: "record", n: k + 1 } : { action: "limit" };
}

/** The latest dispute of the target when no ruling of the target has the same number. Pure. */
export function openDispute(records: readonly StepRecord[], target: string): StepRecord | undefined {
  const latest = records.findLast((record) => record.target === target && record.step === "dispute");
  if (latest === undefined) return undefined;
  const ruled = records.some((record) => record.target === target && record.step === "ruling" && record.n === latest.n);
  return ruled ? undefined : latest;
}

/** What a verdict may not change: a rejection touches nothing, an acceptance touches only the test folder. Pure. */
export function rulingProblems(input: { readonly verdict: Verdict; readonly changed: readonly string[]; readonly testDir: string }): Problem[] {
  const { verdict, changed, testDir } = input;
  if (verdict === "rejected") {
    return changed.length > 0 ? [problem("RULING_TOUCHED_TESTS", `a rejected dispute must change no file; changed: ${changed.join(", ")}`, 1)] : [];
  }
  if (changed.length === 0) return [problem("RULING_NO_CHANGE", "an accepted dispute must change the disputed test, but no file changed", 1)];
  const outside = changed.filter((path) => !path.startsWith(`${testDir}/`));
  return outside.length > 0 ? [problem("RULING_TOUCHED_CODE", `an accepted dispute may only change files under ${testDir}/; changed: ${outside.join(", ")}`, 1)] : [];
}

const AC_IN_TITLE = /^REQ-\d+\/S-\d+\/AC-\d+(?!\d)/;

interface TitleAt {
  readonly title: string;
  readonly criterion: string;
  readonly line: number;
}

/**
 * Each test title of a source that starts with a full AC ID, with that ID and its line, counted from 1. A title is
 * searched from the end of the previous one, since `testTitles` gives them in the order of the source. Pure.
 */
function titleLines(source: string): TitleAt[] {
  const found: TitleAt[] = [];
  let from = 0;
  for (const title of testTitles(source)) {
    const criterion = AC_IN_TITLE.exec(title)?.[0];
    if (criterion === undefined) continue;
    const index = source.indexOf(title, from);
    from = index + title.length;
    found.push({ title, criterion, line: source.slice(0, index).split("\n").length });
  }
  return found;
}

/** The test that holds `line`: the last one starting at or before it, else the first one of the file. Pure. */
function testAt(source: string, line: number, strict = false): TitleAt | undefined {
  const titles = titleLines(source);
  const found = titles.findLast((item) => item.line <= line);
  if (!strict) return found ?? titles[0];
  if (found === undefined) return undefined;
  const lines = source.split("\n");
  const indent = /^\s*/.exec(lines[found.line - 1] ?? "")?.[0] ?? "";
  let end = lines.length;
  for (let index = found.line; index < lines.length; index += 1) {
    if (lines[index] === `${indent}});` || lines[index] === `${indent}})`) {
      end = index + 1;
      break;
    }
  }
  return line <= end ? found : undefined;
}

export interface SupportInput {
  readonly componentPath: string;
  /** Files the story changed since its integration branch that still exist. */
  readonly changed: readonly string[];
  /** The story's test files. */
  readonly storyTests: readonly string[];
  /** Each file of the component with the files its relative imports name. */
  readonly imports: Readonly<Record<string, readonly string[]>>;
}

/** The first story test file, in sorted order, that imports each support file of the story, directly or not. Pure. */
export function supportTests(input: SupportInput): Record<string, string> {
  const { componentPath, storyTests } = input;
  const found: Record<string, string> = {};
  for (const file of input.changed) {
    if (!isUnder(file, `${componentPath}/test`) || !/\.[cm]?[jt]sx?$/.test(file)) continue;
    if (storyTests.includes(file) || isHostTest(file, componentPath)) continue;
    const test = impactedTests({ imports: input.imports, changed: [file], testFiles: storyTests })[0];
    if (test !== undefined) found[file] = test;
  }
  return found;
}

/** The test a dispute on a place names, and the sentence its claim ends with when the place is in a support file. Pure. */
function disputedTest(
  input: Pick<LintDisputeInput, "sources" | "supportOf" | "supportSources">,
  place: { readonly file: string; readonly line: number },
  strict = false,
): (TitleAt & { readonly file: string; readonly sentence: string }) | undefined {
  const importer = input.supportOf?.[place.file];
  const file = importer ?? place.file;
  const source = (importer === undefined ? undefined : input.supportSources?.[file]) ?? input.sources[file] ?? "";
  const test = importer === undefined ? testAt(source, place.line, strict) : titleLines(source)[0];
  if (test === undefined) return undefined;
  const sentence = importer === undefined ? "" : ` The fault is in ${place.file}, a support file that this story's red wrote.`;
  return { ...test, file, sentence };
}

/** Most linter messages on the code that a claim lists. */
const MAX_CLAIM_MESSAGES = 10;

/**
 * The sentence of a claim on the linter's messages in the code, errors first: a fault there may be what a check reports in
 * the tests, and nothing else tells the arbiter of it. Empty without a message. Pure.
 */
function codeSentence(messages: readonly LintMessage[] = []): string {
  if (messages.length === 0) return "";
  const errors = messages.filter((item) => item.severity === "error");
  const shown = [...errors, ...messages.filter((item) => item.severity !== "error")].slice(0, MAX_CLAIM_MESSAGES).map((item) => `${item.file}:${String(item.line)} ${item.rule}: ${item.message}`);
  const more = messages.length > shown.length ? `; and ${String(messages.length - shown.length)} more` : "";
  return ` The linter also reports in the code, which the test author may not edit; when such a message is the cause of the evidence, the test is right (${shown.join("; ")}${more}).`;
}

export interface ReachDisputeInput {
  readonly target: string;
  readonly name: string;
  readonly places: readonly { readonly file: string; readonly line: number }[];
  /** Text of each story test file, by path. */
  readonly sources: Readonly<Record<string, string>>;
  /** The test file of each support file of the story, by path. */
  readonly supportOf?: Readonly<Record<string, string>>;
  /** Text of each test file of `supportOf`, which may not name the story, by path. */
  readonly supportSources?: Readonly<Record<string, string>>;
  /** The lines of the check output that name a place, by `file:line`. */
  readonly evidence: Readonly<Record<string, string>>;
  /** Linter messages on the source files the story changed; the claim names them. */
  readonly inSources?: readonly LintMessage[];
  readonly records: readonly StepRecord[];
  readonly max: number;
}

/**
 * The dispute the factory opens itself when a check fails only in the story's tests (REQ-015/S-5). Undefined when the
 * first place is in no test whose title names an AC, at the dispute limit, or after a rejected ruling. Pure.
 */
export function reachDispute(input: ReachDisputeInput): Dispute | undefined {
  const { target, records } = input;
  const first = input.places[0];
  if (first === undefined) return undefined;
  if (records.filter((record) => record.target === target && record.step === "dispute").length >= input.max) return undefined;
  if (records.findLast((record) => record.target === target && record.step === "ruling")?.verdict === "rejected") return undefined;
  const test = disputedTest(input, first, true);
  if (test === undefined) return undefined;
  const lines = input.places.map((place) => {
    const key = `${place.file}:${String(place.line)}`;
    return `${key} ${input.evidence[key] ?? ""}`.trimEnd();
  });
  return {
    test: test.file,
    title: test.title,
    criterion: test.criterion,
    claim: `Opened by the factory: the check ${input.name} fails only in the story's tests, which the developer may not edit. Fix the tests without changing what they prove.${codeSentence(input.inSources)}${test.sentence}`,
    evidence: lines.join("\n"),
  };
}

/** The title of the test that holds `line`: the last one starting at or before it, else the first one of the file. Pure. */
export function testTitleAt(source: string, line: number): string | undefined {
  return testAt(source, line)?.title;
}

export interface LintDisputeInput {
  readonly target: string;
  readonly testDir: string;
  /** The checks that failed after the developer run. */
  readonly failures: readonly { readonly name: string }[];
  /** Linter messages on the story's test and support files, with the code in place. */
  readonly testLint: readonly LintMessage[];
  /** Linter errors on the source files the story changed, without its warnings. */
  readonly sourceLint: readonly LintMessage[];
  /** Linter warnings on those files: they hold no dispute back, and the claim names them. */
  readonly inSources?: readonly LintMessage[];
  /** Text of each story test file, by path. */
  readonly sources: Readonly<Record<string, string>>;
  /** The test file of each support file of the story, by path. */
  readonly supportOf?: Readonly<Record<string, string>>;
  /** Text of each test file of `supportOf`, which may not name the story, by path. */
  readonly supportSources?: Readonly<Record<string, string>>;
  readonly records: readonly StepRecord[];
  /** Most disputes a story may have (ADR-0011). */
  readonly max: number;
}

/**
 * The dispute the factory opens itself when the green checks fail only because the linter rejects a story test
 * (hotfix during REQ-013/S-2): the red gate cannot see a typed-lint message while the module under test does not
 * exist, and the developer may not edit tests. Undefined when a story test, a forbidden pattern or a source folder
 * fails, when the changed source files have linter errors, when no story test has one, at the dispute limit, or
 * after a rejected ruling, so the developer keeps the problem. Pure.
 */
export function lintDispute(input: LintDisputeInput): Dispute | undefined {
  const { target, testDir, records } = input;
  if (input.failures.length === 0 || !input.failures.every((check) => check.name.startsWith("rule "))) return undefined;
  if (input.sourceLint.length > 0) return undefined;
  const messages = input.testLint.filter((item) => isUnder(item.file, testDir));
  const first = messages[0];
  if (first === undefined) return undefined;
  if (records.filter((record) => record.target === target && record.step === "dispute").length >= input.max) return undefined;
  if (records.findLast((record) => record.target === target && record.step === "ruling")?.verdict === "rejected") return undefined;
  const test = disputedTest(input, first);
  if (test === undefined) return undefined;
  const lines = messages.map((item) => `${item.file}:${String(item.line)} ${item.rule}: ${item.message}`);
  return {
    test: test.file,
    title: test.title,
    criterion: test.criterion,
    claim:
      "Opened by the factory: with the code in place, the linter rejects this story's tests, and the developer may not edit tests. " +
      `Fix the tests so that they lint clean without changing what they prove.${codeSentence(input.inSources)}${test.sentence}`,
    evidence: lines.join("\n"),
  };
}
