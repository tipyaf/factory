import type { Problem } from "../spec/read.ts";
import { readKeys } from "./dispute.ts";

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
