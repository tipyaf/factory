import { join } from "node:path";
import { nodeFs } from "../cli/node-fs.ts";
import { parseSpecText } from "../spec/read.ts";
import { requestScreen, screenQuestion, type ScreenDecision } from "../story/bug-design.ts";
import { readLoopConfig } from "../story/config.ts";
import { withQuestionsLock } from "./questions-lock.ts";
import { appendRecord, parseJsonLines } from "./records.ts";

const QUESTIONS_FILE = ".factory/state/questions.jsonl";

async function readText(root: string, path: string): Promise<string> {
  return (await nodeFs.readText(join(root, path))) ?? "";
}

type Questions = readonly Readonly<Record<string, unknown>>[];

async function readQuestions(root: string): Promise<Questions> {
  return parseJsonLines<Record<string, unknown>>(await readText(root, QUESTIONS_FILE));
}

/**
 * The screen decision of a request as the files of `root` say it; none for anything but a bug with no dossier.
 * Without `known`, the questions file is read only when an answer can change the decision.
 */
export async function readScreen(root: string, request: string, known?: Questions): Promise<ScreenDecision | undefined> {
  const folder = `.factory/requests/${request}`;
  const read = parseSpecText(await readText(root, `${folder}/request.md`));
  const facts = {
    request,
    front: read.ok ? read.file.frontMatter : {},
    dossier: await nodeFs.isDirectory(join(root, folder, "dossier")),
    declared: readLoopConfig(await readText(root, ".factory/project.yaml")).components,
  };
  const decision = requestScreen({ ...facts, questions: known ?? [] });
  if (known !== undefined || decision === undefined || (decision.decision !== "ask" && decision.source === "request")) return decision;
  return requestScreen({ ...facts, questions: await readQuestions(root) });
}

/** Appends the screen question of a bug in doubt that has none open. */
export async function askScreenQuestion(root: string, request: string): Promise<void> {
  // An answer never makes a doubt: with no doubt before it, neither the lock nor the questions file is needed.
  if ((await readScreen(root, request, []))?.decision !== "ask") return;
  await withQuestionsLock(root, async () => {
    const questions = await readQuestions(root);
    const record = screenQuestion({
      request,
      decision: await readScreen(root, request, questions),
      questions,
      at: new Date().toISOString(),
      level: readLoopConfig(await readText(root, ".factory/project.yaml")).level,
    });
    if (record !== undefined) await appendRecord(join(root, QUESTIONS_FILE), record);
  });
}
