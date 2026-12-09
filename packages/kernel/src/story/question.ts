import type { Problem } from "../spec/read.ts";
import type { OverrideRecord } from "../state/records.ts";
import { readKeys } from "./dispute.ts";
import { openDefect, type AnswerRecord } from "./run.ts";
import type { StepRecord } from "./steps.ts";

export interface Question {
  readonly question: string;
  readonly blocks: string;
  readonly recommended: string;
  readonly why: string;
}

export interface QuestionRead {
  readonly question?: Question;
  readonly problems: readonly Problem[];
}

/** Reads the text of `.fx/question.yaml`: the question or its problems. Pure. */
export function readQuestion(text: string): QuestionRead {
  const { values, problems } = readKeys(text, "QUESTION_INVALID", ["question", "blocks", "recommended", "why"], () => undefined);
  if (values === undefined) return { problems };
  return {
    question: { question: values["question"] ?? "", blocks: values["blocks"] ?? "", recommended: values["recommended"] ?? "", why: values["why"] ?? "" },
    problems,
  };
}

/** `Q-<n>`, one more than the number of `question` records. Pure. */
export function nextQuestionId(records: readonly Readonly<Record<string, unknown>>[]): string {
  return `Q-${String(records.filter((item) => item["record"] === "question").length + 1)}`;
}

export type InboxItem =
  | { readonly target: string; readonly kind: string; readonly at: string; readonly summary?: string }
  | { readonly id: string; readonly target: string; readonly question: string; readonly recommended: string; readonly at: string };

export interface InboxInput {
  readonly steps: readonly StepRecord[];
  readonly overrides: readonly OverrideRecord[];
  readonly questions: readonly Readonly<Record<string, unknown>>[];
}

/** The answer records among the `questions.jsonl` records. Pure. */
export function answersOf(questions: readonly Readonly<Record<string, unknown>>[]): AnswerRecord[] {
  return questions.flatMap((item) => (item["record"] === "answer" ? [{ id: String(item["id"]), at: String(item["at"]) }] : []));
}

/** The answered questions of `target`, each with its answer, oldest question first. Pure. */
export function answeredQuestions(records: readonly Readonly<Record<string, unknown>>[], target: string): { id: string; question: string; text: string }[] {
  const answers = new Map<string, string>();
  for (const item of records) if (item["record"] === "answer") answers.set(String(item["id"]), typeof item["text"] === "string" ? item["text"] : "");
  return records
    .filter((item) => item["record"] === "question" && item["target"] === target && answers.has(String(item["id"])))
    .sort((a, b) => String(a["at"]).localeCompare(String(b["at"])))
    .map((item) => ({ id: String(item["id"]), question: String(item["question"]), text: answers.get(String(item["id"])) ?? "" }));
}

/** What waits for the human: open defects, then unanswered questions, each group in `at` order. Pure. */
export function inboxItems(input: InboxInput): InboxItem[] {
  const answers = answersOf(input.questions);
  const targets = [...new Set(input.steps.filter((record) => record.step === "defect").map((record) => record.target))];
  const defects: InboxItem[] = targets
    .flatMap((target) => openDefect(input.steps, input.overrides, target, answers) ?? [])
    .sort((a, b) => a.at.localeCompare(b.at))
    .map((defect) => ({
      target: defect.target,
      kind: defect.kind ?? "unknown",
      at: defect.at,
      ...(defect.diagnosis?.summary === undefined ? {} : { summary: defect.diagnosis.summary }),
    }));
  const answered = new Set(answers.map((record) => record.id));
  const open: InboxItem[] = input.questions
    .filter((item) => item["record"] === "question" && !answered.has(String(item["id"])))
    .sort((a, b) => String(a["at"]).localeCompare(String(b["at"])))
    .map((item) => ({ id: String(item["id"]), target: String(item["target"]), question: String(item["question"]), recommended: String(item["recommended"]), at: String(item["at"]) }));
  return [...defects, ...open];
}

export type AnswerCheck = { readonly ok: true } | { readonly ok: false; readonly code: "QUESTION_UNKNOWN" | "QUESTION_ANSWERED"; readonly message: string };

/** Whether `id` names a question still waiting for an answer. Pure. */
export function checkAnswerable(questions: readonly Readonly<Record<string, unknown>>[], id: string): AnswerCheck {
  if (!questions.some((item) => item["record"] === "question" && item["id"] === id)) return { ok: false, code: "QUESTION_UNKNOWN", message: `no question ${id}` };
  if (answersOf(questions).some((item) => item.id === id)) return { ok: false, code: "QUESTION_ANSWERED", message: `question ${id} is already answered` };
  return { ok: true };
}
