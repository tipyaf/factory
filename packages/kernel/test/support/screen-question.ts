import { jsonLines } from "./story-repo.ts";

/** REQ-066/S-3: the screen questions the kernel leaves to the user. */

export const QUESTIONS = ".factory/state/questions.jsonl";

const FIELDS = ["id", "target", "agent", "blocks", "question", "recommended"];

/** The question number `n` on whether the bug of `request` changes a screen. */
export function screenQuestion(request: string, n = 1): Record<string, unknown> {
  return {
    id: `Q-${request}-${String(n)}`,
    target: request,
    agent: "kernel",
    blocks: "design",
    question: `Does the bug of ${request} change a screen? Answer changed or unchanged.`,
    recommended: "changed",
  };
}

/** Every `question` record of `questions.jsonl`, oldest first, with the fields of `screenQuestion` only. */
export async function askedQuestions(root: string): Promise<Record<string, unknown>[]> {
  const records = (await jsonLines(root, QUESTIONS)).filter((item) => item["record"] === "question");
  return records.map((item) => Object.fromEntries(FIELDS.map((name) => [name, item[name]])));
}
