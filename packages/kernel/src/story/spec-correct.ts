import type { Stage } from "../gate/required-items.ts";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import type { GateRecord } from "../state/records.ts";
import { lineFamily, type Family } from "./notes-lines.ts";
import { neutralise, quoteData, render, type PromptTemplates } from "./prompts.ts";
import { answersOf } from "./question.ts";
import type { StepRecord } from "./steps.ts";

/** The decisions of the correction rounds of a refused stage (REQ-076/S-3); no I/O. */

export type CorrectionClass = "writer" | "person" | "none";

export interface StagedProblem {
  /** The stage of the record that holds the problem. */
  readonly stage: Stage;
  readonly problem: Problem;
}

export interface CorrectionInput {
  readonly stage: Stage;
  readonly problems: readonly StagedProblem[];
  /** The stage is in `gates.verify`. */
  readonly judged: boolean;
  /** The `Notes` lines the writer added. */
  readonly own: readonly string[];
  /** The `Notes` lines a person wrote. */
  readonly persons: readonly string[];
  /** The request has a `spec_written` step. */
  readonly written: boolean;
  /** A person has answered. */
  readonly answered: boolean;
}

const ROUNDS = 2;
const STOPPED = /^(USAGE_LIMIT|COST_CAP_REACHED|AMEND_.*|ACTOR_.*)$/;
const WRITER_CODES = new Set(["SPEC_WRITE_SCOPE", "SPEC_WRITE_PROTECTED", "SPEC_WRITE_NOTES", "SPEC_WRITE_INVALID", "SPEC_CORRECT_PASSED"]);
const WRITER_ITEMS = new Set(["behaviour-described", "ac-verifiable", "scope-covered"]);
export const LINE_ITEMS: ReadonlyMap<string, Family> = new Map([["security-line-true", "security"], ["probe-line-true", "probe"]]);
const REASONED_STARTS: Readonly<Record<Family, string>> = { security: "No security item:", probe: "No probe:" };
const SCOPE_ITEM = "scope-covered";
const STORY_PATH = /\/stories\/(S-[1-9]\d*)\.md$/;

/** Whether a problem is one of a run that gave nothing to correct: stopped, ended in error or not copied. */
export function correctedNothing(code: string): boolean {
  return /^(USAGE_LIMIT|COST_CAP_REACHED)$/.test(code) || (code.startsWith("SPEC_WRITE_") && !WRITER_CODES.has(code));
}

export function refusedItem(item: Problem): string | undefined {
  return item.code === "VERIFIER_REFUSED" ? item.message.split(":")[0] : undefined;
}

function wrote(lines: readonly string[], family: Family): boolean {
  return lines.some((line) => lineFamily(line) === family);
}

/** `fixed` is a person's even after an answer; `verdict` is left out beside another owner. */
type Owner = CorrectionClass | "fixed" | "verdict";

function lineOwner(code: string, input: CorrectionInput): Owner | undefined {
  const family: Family | undefined = code.startsWith("SECURITY_ITEM_") ? "security" : code === "PROBE_LINE_MISSING" ? "probe" : undefined;
  if (family === undefined) return undefined;
  if (wrote(input.persons, family)) return "fixed";
  if (code === "SECURITY_ITEM_UNKNOWN") return !wrote(input.own, family) ? "fixed" : input.judged ? "writer" : "person";
  if (input.judged) return "writer";
  // Unjudged, the writer may add `**Probe**: probe.md` but no security line.
  return family === "security" ? "fixed" : "person";
}

function ownerOf({ stage, problem: item }: StagedProblem, input: CorrectionInput): Owner {
  const { code, message } = item;
  if (STOPPED.test(code)) return "none";
  if (stage !== input.stage) return "none";
  if (code === "VERDICT_INVALID") return "verdict";
  if (WRITER_CODES.has(code)) return "writer";
  if (code.startsWith("SPEC_WRITE_")) return "none";
  const checklist = new RegExp(`/checklists/${input.stage}(-S-[^/]*)?\\.yaml$`);
  if (/\/stories\/[^/]+\.md$/.test(item.path ?? "") || checklist.test(item.path ?? "")) return "writer";
  if (code === "CHECKLIST_MISSING") return checklist.test(message) ? "writer" : "person";
  const refused = refusedItem(item);
  if (refused !== undefined) {
    if (WRITER_ITEMS.has(refused)) return "writer";
    const family = LINE_ITEMS.get(refused);
    if (family !== undefined) return wrote(input.own, family) ? "writer" : "fixed";
    return refused === "need-described" ? "fixed" : "person";
  }
  if (code === "PROBE_FILE_MISSING") return "fixed";
  return lineOwner(code, input) ?? "person";
}

/** Who can correct the refusal of a stage. Pure. */
export function correctionClass(input: CorrectionInput): CorrectionClass {
  // `SPEC_WRITE_INVALID` carries the problems of the writer's files.
  const carried = input.problems.some((item) => item.problem.code === "SPEC_WRITE_INVALID");
  const owners = input.problems.map((item): Owner => {
    const owner = ownerOf(item, input);
    if (owner === "person" && (input.answered || carried)) return "writer";
    return owner;
  });
  const result: CorrectionClass = owners.some((owner) => owner === "person" || owner === "fixed")
    ? "person"
    : owners.includes("none") || !owners.includes("writer")
      ? "none"
      : "writer";
  return result === "none" || input.written ? result : "person";
}

type QuestionRecords = readonly Readonly<Record<string, unknown>>[];

/** When each question of the request on this stage was answered. */
export function answerTimes(questions: QuestionRecords, request: string, stage: Stage): string[] {
  const ids = new Set(questions.filter((item) => item["record"] === "question" && item["target"] === request && item["stage"] === stage).map((item) => String(item["id"])));
  return answersOf(questions).filter((answer) => ids.has(answer.id)).map((answer) => answer.at);
}

const STOPPED_CODE = /^(USAGE_LIMIT|COST_CAP_REACHED)$/;

/** Whether the writer run of a correction was stopped by a usage limit or a cost cap. */
function neverRan(after: readonly StepRecord[], request: string): boolean {
  const run = after.find((record) => record.target === request && (record.step === "spec_written" || record.step === "spec_correction"));
  return run?.step === "spec_written" && (run.problems ?? []).some((item) => STOPPED_CODE.test(item.code));
}

/** The correction runs still allowed: 2, less those that ran since the latest answered question. Pure. */
export function roundsLeft(steps: readonly StepRecord[], questions: QuestionRecords, request: string, stage: Stage): number {
  const since = answerTimes(questions, request, stage).sort().at(-1) ?? "";
  const run = steps.filter(
    (record, index) => record.step === "spec_correction" && record.target === request && record.stage === stage && record.at > since && !neverRan(steps.slice(index + 1), request),
  );
  return Math.max(0, ROUNDS - run.length);
}

/** The number of the next correction run. */
export function nextRound(left: number): number {
  return ROUNDS - left + 1;
}

/** The families whose reasoned line, as the writer held it then, the verifier refused. Pure. */
export function refusedFamilies(records: readonly GateRecord[], steps: readonly StepRecord[]): Family[] {
  const refused = new Set<Family>();
  for (const record of records) {
    const held = steps.findLast((step) => step.target === record.target && step.step === "spec_written" && step.result === "pass" && step.at <= record.at)?.notes ?? [];
    for (const item of record.verifier?.items ?? []) {
      const family = item.verdict === "refuse" ? LINE_ITEMS.get(item.id) : undefined;
      if (family !== undefined && held.some((line) => line.startsWith(REASONED_STARTS[family]))) refused.add(family);
    }
  }
  return (["security", "probe"] as const).filter((family) => refused.has(family));
}

export function scopeRefused(problems: readonly Problem[]): boolean {
  return problems.some((item) => refusedItem(item) === SCOPE_ITEM);
}

/** The stories no correction may change: those that passed, unless the scope was refused and every story passed. Pure. */
export function frozenStories(input: { readonly stories: readonly string[]; readonly passed: readonly string[]; readonly scopeRefused: boolean }): string[] {
  const all = input.stories.every((story) => input.passed.includes(story));
  return input.scopeRefused && all ? [] : [...input.passed];
}

function filesOfStory(request: string, story: string): string[] {
  const folder = `.factory/requests/${request}`;
  return [`${folder}/stories/${story}.md`, `${folder}/checklists/specs-${story}.yaml`];
}

/** The spec files a correction run starts from: the refused draft over the main checkout, except the frozen stories'. Pure. */
export function correctionFiles<T>(input: { readonly request: string; readonly main: ReadonlyMap<string, T>; readonly draft: ReadonlyMap<string, T>; readonly frozen: readonly string[] }): Map<string, T> {
  const files = new Map([...input.main, ...input.draft]);
  for (const path of input.frozen.flatMap((story) => filesOfStory(input.request, story))) {
    const kept = input.main.get(path);
    if (kept !== undefined) files.set(path, kept);
  }
  return files;
}

/** The refused draft of a run: what it staged, and each story it removed, with its checklist, as it was given. Pure. */
export function refusedDraft<T>(input: { readonly request: string; readonly given: ReadonlyMap<string, T>; readonly staged: ReadonlyMap<string, T> }): Map<string, T> {
  const { request, given, staged } = input;
  const removed = [...given.keys()].filter((path) => !staged.has(path)).flatMap((path) => {
    const story = STORY_PATH.exec(path)?.[1];
    return story === undefined ? [] : filesOfStory(request, story);
  });
  const restored = removed.flatMap((path) => {
    const kept = given.get(path);
    return kept === undefined || staged.has(path) ? [] : [[path, kept] as const];
  });
  return new Map([...staged, ...restored]);
}

/** A changed byte of a frozen story or of its checklist, and any removed story file, are refused. Pure. */
export function passedChanges(input: { readonly request: string; readonly given: ReadonlyMap<string, Buffer>; readonly staged: ReadonlyMap<string, Buffer>; readonly frozen: readonly string[] }): Problem[] {
  const { request, given, staged, frozen } = input;
  const refused = (path: string, message: string): Problem => ({ ...problem("SPEC_CORRECT_PASSED", message, 1), path });
  const removed = [...given.keys()].filter((path) => STORY_PATH.test(path) && !staged.has(path));
  const changed = frozen.flatMap((story) =>
    filesOfStory(request, story).filter((path) => {
      const before = given.get(path);
      return before !== undefined && !removed.includes(path) && !(staged.get(path)?.equals(before) ?? false);
    }).map((path) => refused(path, `${story} passed its gate; the spec writer may not change ${path}`)),
  );
  return [...removed.map((path) => refused(path, `the spec writer removed ${STORY_PATH.exec(path)?.[1] ?? path}; a correction removes no story`)), ...changed];
}

export interface SpecCorrectPromptInput {
  readonly problems: readonly Problem[];
  /** The stories the run may not change. */
  readonly passed: readonly string[];
  readonly own: readonly string[];
  readonly refused: readonly Family[];
  /** What a person answered on this stage. */
  readonly answers?: readonly string[];
  readonly templates: PromptTemplates;
}

/** The section a correction run adds to the spec writer's prompt. Pure. */
export function specCorrectPrompt(input: SpecCorrectPromptInput): string {
  const lines = input.problems.map((item) => `- ${item.path === undefined || item.path === "" ? "" : `${item.path} `}${item.code} ${item.message}`);
  return render(input.templates, "spec-correct", {
    problems: quoteData("problems", lines.join("\n")),
    passed: input.passed.map((story) => `- ${story}`).join("\n"),
    own: quoteData("own lines", input.own.map((line) => `- ${line}`).join("\n")),
    "security-refused": input.refused.includes("security") ? "yes" : "",
    "probe-refused": input.refused.includes("probe") ? "yes" : "",
    answers: neutralise((input.answers ?? []).map((text) => `- ${text.trim()}`).join("\n")),
  });
}
