import type { Stage } from "../gate/required-items.ts";
import type { Problem } from "../spec/read.ts";
import type { GateRecord, RecordedProblem } from "../state/records.ts";
import { STALE_DESIGN } from "./need.ts";
import { lineFamily, type Family } from "./notes-lines.ts";
import { answersOf, nextQuestionId } from "./question.ts";
import { SCHEDULE_STAGES, type ScheduleStage } from "./schedule.ts";
import { answerTimes, correctedNothing, LINE_ITEMS, refusedItem } from "./spec-correct.ts";
import type { StepRecord } from "./steps.ts";

/** The decisions on the specs of the writer and the question on what no round corrects (REQ-076/S-4); no I/O. */

type Records = readonly Readonly<Record<string, unknown>>[];

interface Amendment {
  readonly at: string;
  readonly target: string;
}

function amendedSince(amendments: readonly Amendment[], request: string, at: string): boolean {
  return amendments.some((item) => (item.target === request || item.target.startsWith(`${request}/`)) && item.at > at);
}

/** Whether no `spec_gated` pass and no amendment follows the writer's run. */
export function specsPending(steps: readonly StepRecord[], amendments: readonly Amendment[], request: string): boolean {
  const own = steps.filter((record) => record.target === request);
  const written = own.filter((record) => record.step === "spec_written");
  const anchor = written.findLast((record) => record.result === "pass") ?? written[0];
  if (anchor === undefined) return false;
  const gated = own.slice(own.indexOf(anchor) + 1).some((record) => record.step === "spec_gated" && record.result === "pass");
  return !gated && !amendedSince(amendments, request, anchor.at);
}

function unanswered(questions: Records, request: string): Records {
  const answered = new Set(answersOf(questions).map((answer) => answer.id));
  return questions.filter((item) => item["record"] === "question" && item["target"] === request && !answered.has(String(item["id"])));
}

/** The stages of a request that wait for an answer: no pass of the stage and no amendment followed the question. */
export function askedStages(questions: Records, gates: readonly GateRecord[], amendments: readonly Amendment[], request: string): ScheduleStage[] {
  const open = unanswered(questions, request);
  return SCHEDULE_STAGES.filter((stage) =>
    open.some((question) => {
      const at = String(question["at"]);
      const passed = gates.some((gate) => gate.stage === stage && gate.target === request && gate.result === "pass" && gate.at > at);
      return question["stage"] === stage && !passed && !amendedSince(amendments, request, at);
    }),
  );
}

const STOPPED = /^(USAGE_LIMIT|COST_CAP_REACHED)$/;

/** Whether a usage limit or a cost cap stopped the run: that is never asked. */
export function stopped(problems: readonly { readonly code: string }[]): boolean {
  return problems.some((item) => STOPPED.test(item.code));
}

export function verdictOnly(problems: readonly { readonly code: string }[]): boolean {
  return problems.length > 0 && problems.every((item) => item.code === "VERDICT_INVALID");
}

/** The problems of the latest recorded refusal of the specs, the runs that gave nothing to correct left out. */
export function latestRefusal(steps: readonly StepRecord[], request: string): readonly RecordedProblem[] {
  const refusals = steps.filter(
    (record) =>
      record.target === request &&
      (((record.step === "spec_written" || record.step === "spec_gated") && record.result === "fail") || (record.step === "spec_correction" && record.stage === "specs")),
  );
  for (const record of refusals.reverse()) {
    const problems = (record.problems ?? []).filter((item) => !correctedNothing(item.code));
    if (problems.length > 0) return problems;
  }
  return [];
}

/** Whether an answer on the specs has not been followed by a gating or a passing run of the writer. */
export function answerWaiting(steps: readonly StepRecord[], questions: Records, request: string): boolean {
  const answered = answerTimes(questions, request, "specs").sort().at(-1);
  if (answered === undefined) return false;
  // A gating that was stopped judged nothing anew.
  const gating = (record: StepRecord): boolean => record.step === "spec_gated" && !stopped(record.problems ?? []);
  return !steps.some((record) => record.target === request && record.at >= answered && (gating(record) || (record.step === "spec_written" && record.result === "pass")));
}

/** Whether a `VERDICT_INVALID` alone is asked about: that of another stage blocks with its problems. */
export function verdictAsked(stage: Stage, problems: readonly { readonly stage: Stage; readonly problem: Problem }[]): boolean {
  return verdictOnly(problems.map((item) => item.problem)) && problems.every((item) => item.stage === stage);
}

export interface StageQuestionInput {
  readonly request: string;
  readonly stage: Stage;
  readonly problems: readonly Problem[];
  /** The stage is in `gates.verify`. */
  readonly judged: boolean;
  /** The `Notes` lines the writer added. */
  readonly own: readonly string[];
  /** The `Notes` lines a person wrote. */
  readonly persons: readonly string[];
  readonly questions: Records;
  /** An answer on the Need makes a validated design stale (REQ-076/S-5). */
  readonly stale?: boolean;
}

export interface StageQuestion {
  readonly id: string;
  readonly target: string;
  readonly agent: "kernel";
  readonly stage: Stage;
  readonly topic: "need" | "correction";
  readonly question: string;
  readonly recommended: string;
}

function lineRefused(item: Problem): Family | undefined {
  const refused = refusedItem(item);
  if (refused !== undefined) return LINE_ITEMS.get(refused);
  if (item.code.startsWith("SECURITY_ITEM_")) return "security";
  return item.code === "PROBE_LINE_MISSING" ? "probe" : undefined;
}

function advice(item: Problem, input: StageQuestionInput): string {
  if (item.code === "PROBE_FILE_MISSING") return "Make the file probe.md in the request folder, or write a `No probe:` line in `Notes` of request.md";
  if (item.code === "VERDICT_INVALID") return "Repair what stops the verifier from writing a valid verdict";
  const family = lineRefused(item);
  if (family !== undefined) {
    const wrote = (lines: readonly string[]): boolean => lines.some((line) => lineFamily(line) === family);
    if (wrote(input.persons)) return `Change your ${family} line in \`Notes\` of request.md`;
    if (refusedItem(item) === undefined && !input.judged) return `Write the ${family} line in \`Notes\` of request.md`;
  }
  return "Say what the spec writer must do";
}

/** The question on a refused stage; none while one of the request and stage is unanswered. */
export function stageQuestion(input: StageQuestionInput): StageQuestion | undefined {
  const { request, stage, problems, questions } = input;
  if (unanswered(questions, request).some((item) => item["stage"] === stage)) return undefined;
  const need = problems.filter((item) => refusedItem(item) === "need-described");
  const asked = need.length > 0 ? need : problems;
  const lines = asked.map((item) => `- ${item.path === undefined || item.path === "" ? "" : `${item.path} `}${item.code} ${item.message}`);
  return {
    id: nextQuestionId(questions),
    target: request,
    agent: "kernel",
    stage,
    topic: need.length > 0 ? "need" : "correction",
    question: [`The ${stage} of ${request} are refused and no correction run can solve it:`, ...lines, ...(need.length > 0 && input.stale === true ? [STALE_DESIGN] : [])].join("\n"),
    recommended:
      need.length > 0
        ? "Answer this question with what the Need lacks; the kernel adds your answer to the Need word for word, so do not edit `## Need` by hand."
        : `${[...new Set(asked.map((item) => advice(item, input)))].join("; ")}; then answer this question.`,
  };
}
