import { rm } from "node:fs/promises";
import { join } from "node:path";
import { nodeFs } from "../cli/node-fs.ts";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import { appendRecord, parseJsonLines } from "../state/records.ts";
import { answeredQuestions, nextQuestionId, readQuestion } from "../story/question.ts";
import { appendDefect } from "./diagnose.ts";
import { discardLeftovers } from "./discard.ts";
import type { Clock } from "./start.ts";
import type { StoryContext } from "./story-context.ts";

export const QUESTION_FILE = ".fx/question.yaml";
const DISPUTE_FILE = ".fx/dispute.yaml";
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

/** Reads and deletes `.fx/question.yaml`; a valid question is recorded and stops the story (ADR-0020). */
export async function handleQuestion(context: StoryContext, clock: Clock, agent: string): Promise<QuestionHandled> {
  const file = join(context.names.worktree, QUESTION_FILE);
  const text = await nodeFs.readText(file);
  if (text === undefined) return {};
  await rm(file, { force: true });
  const read = readQuestion(text);
  if (read.question === undefined) return { invalid: read.problems };
  const path = join(context.root, QUESTIONS_FILE);
  const id = nextQuestionId(parseJsonLines<{ record?: string }>((await nodeFs.readText(path)) ?? ""));
  await appendRecord(path, { record: "question", at: clock(), level: context.config.level, id, target: context.target, agent, ...read.question });
  await discardLeftovers(context, clock);
  await rm(join(context.names.worktree, DISPUTE_FILE), { force: true });
  const open = [problem("QUESTION_OPEN", `question ${id} is open: ${read.question.question}`, 1)];
  await appendDefect(context, clock, "question", open);
  return { stop: open };
}
