import { join } from "node:path";
import { nodeFs } from "../cli/node-fs.ts";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import { withQuestionsLock } from "../state/questions-lock.ts";
import { appendRecord, parseJsonLines } from "../state/records.ts";
import { answeredQuestions, nextQuestionId, readQuestion } from "../story/question.ts";
import { appendDefect } from "./diagnose.ts";
import { discardLeftovers } from "./discard.ts";
import { clearHandoff, readTextInside } from "./inside.ts";
import type { Clock } from "./start.ts";
import type { StoryContext } from "./story-context.ts";

export const QUESTION_FILE = ".fx/question.yaml";
const QUESTIONS_FILE = ".factory/state/questions.jsonl";

/** The answered questions of the target, oldest first (ADR-0020). */
export async function readAnswers(context: StoryContext): Promise<ReturnType<typeof answeredQuestions>> {
  const text = (await nodeFs.readText(join(context.root, QUESTIONS_FILE))) ?? "";
  return answeredQuestions(parseJsonLines<Record<string, unknown>>(text), context.target);
}

export interface QuestionHandled {
  /** Set when a valid question stops the story. */
  readonly stop?: Problem[];
  /** Set when the file is invalid. */
  readonly invalid?: readonly Problem[];
}

/** Reads and deletes, a valid question only once it is recorded, `.fx/question.yaml`; a valid question is recorded and stops the story (ADR-0020). */
export async function handleQuestion(context: StoryContext, clock: Clock, agent: string): Promise<QuestionHandled> {
  const { worktree } = context.names;
  const text = await readTextInside(worktree, QUESTION_FILE);
  const read = text === undefined ? undefined : readQuestion(text);
  if (read?.question === undefined) {
    await clearHandoff(worktree, QUESTION_FILE);
    return read === undefined ? {} : { invalid: read.problems };
  }
  const path = join(context.root, QUESTIONS_FILE);
  const id = await withQuestionsLock(context.root, async () => {
    const next = nextQuestionId(parseJsonLines<{ record?: string }>((await nodeFs.readText(path)) ?? ""));
    await appendRecord(path, { record: "question", at: clock(), level: context.config.level, id: next, target: context.target, agent, ...read.question });
    await clearHandoff(worktree, QUESTION_FILE);
    return next;
  });
  await discardLeftovers(context, clock);
  const open = [problem("QUESTION_OPEN", `question ${id} is open: ${read.question.question}`, 1)];
  return { stop: await appendDefect(context, clock, "question", open) };
}
