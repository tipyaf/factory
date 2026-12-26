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

/** The screen decision of a request as the files of `root` say it; none for anything but a bug with no dossier. */
export async function readScreen(root: string, request: string, questions: readonly Readonly<Record<string, unknown>>[]): Promise<ScreenDecision | undefined> {
  const folder = `.factory/requests/${request}`;
  const read = parseSpecText(await readText(root, `${folder}/request.md`));
  return requestScreen({
    request,
    front: read.ok ? read.file.frontMatter : {},
    dossier: await nodeFs.isDirectory(join(root, folder, "dossier")),
    declared: readLoopConfig(await readText(root, ".factory/project.yaml")).components,
    questions,
  });
}

/** Appends the screen question of a bug in doubt that has none open. */
export async function askScreenQuestion(root: string, request: string): Promise<void> {
  await withQuestionsLock(root, async () => {
    const questions = parseJsonLines<Record<string, unknown>>(await readText(root, QUESTIONS_FILE));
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
