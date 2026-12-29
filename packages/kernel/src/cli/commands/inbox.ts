import { join } from "node:path";
import { git } from "../../git/git.ts";
import { REQUEST_TARGET } from "../../gate/required-items.ts";
import { declaredActor } from "../../gate/override.ts";
import { writeInside } from "../../loop/inside.ts";
import { problem } from "../../spec/common.ts";
import { findFactoryRoot, readProjectLevel } from "../../spec/project.ts";
import type { Problem } from "../../spec/read.ts";
import { appendRecord, OVERRIDES_FILE, parseJsonLines, type OverrideRecord } from "../../state/records.ts";
import { withQuestionsLock } from "../../state/questions-lock.ts";
import { readSteps } from "../../state/steps.ts";
import { appendNeed } from "../../story/need.ts";
import { checkAnswerable, inboxItems, type InboxItem } from "../../story/question.ts";
import { nodeFs } from "../node-fs.ts";
import { EXIT, type Command, type CommandContext } from "../registry.ts";

const QUESTIONS_FILE = ".factory/state/questions.jsonl";

async function readQuestions(root: string): Promise<Record<string, unknown>[]> {
  return parseJsonLines<Record<string, unknown>>((await nodeFs.readText(join(root, QUESTIONS_FILE))) ?? "");
}

async function factoryRoot(context: CommandContext): Promise<string | undefined> {
  const root = await findFactoryRoot(process.cwd(), nodeFs);
  if (root === undefined) context.stderr(`no .factory folder found in ${process.cwd()} or above\n`);
  return root;
}

function oneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function line(item: InboxItem): string {
  if ("id" in item) return `${item.id} ${item.target}: ${oneLine(item.question)} (recommended: ${oneLine(item.recommended)})`;
  return `${item.target}: ${item.kind} defect from ${item.at}${item.summary === undefined ? "" : ` - ${oneLine(item.summary)}`}`;
}

/** `fx inbox` (REQ-012/S-7). */
export const inboxCommand: Command = {
  name: "inbox",
  summary: "List what waits for the human: inbox [--json]",
  async run(context) {
    const json = context.json || context.args.includes("--json");
    if (context.args.some((arg) => arg !== "--json")) {
      context.stderr("usage: fx inbox [--json]\n");
      return EXIT.usage;
    }
    const root = await factoryRoot(context);
    if (root === undefined) return EXIT.usage;
    const items = inboxItems({
      steps: await readSteps(root),
      overrides: parseJsonLines<OverrideRecord>((await nodeFs.readText(join(root, OVERRIDES_FILE))) ?? ""),
      questions: await readQuestions(root),
    });
    if (json) context.stdout(JSON.stringify({ items }) + "\n");
    else context.stdout(items.length === 0 ? "nothing waits for you\n" : items.map((item) => line(item) + "\n").join(""));
    return EXIT.ok;
  },
};

/** Adds the user's answer to `## Need` of the request; only the user may answer (REQ-076/S-5). */
async function addToNeed(root: string, request: string, answer: string): Promise<readonly Problem[]> {
  const declared = declaredActor(process.env);
  if ("problem" in declared) return [declared.problem];
  if (declared.actor !== "user") return [problem("NEED_ANSWER_USER_ONLY", "only the user answers a question about the Need", 1)];
  if (!REQUEST_TARGET.test(request)) return [problem("QUESTION_INVALID", `the question names no request: ${request}`, 1)];
  const path = `.factory/requests/${request}/request.md`;
  const before = (await nodeFs.readText(join(root, path))) ?? "";
  const added = appendNeed(before, answer);
  if (added.text !== undefined && added.text !== before) await writeInside(root, path, added.text);
  return added.problems;
}

/** `fx question answer <Q-id> --text "<answer>"` (REQ-012/S-7). */
export const questionCommand: Command = {
  name: "question",
  summary: 'Answer a question of an agent: question answer <Q-id> --text "<answer>"',
  async run(context) {
    const json = context.json || context.args.includes("--json");
    const args = context.args.filter((arg) => arg !== "--json");
    const [name, id, flag, text, ...rest] = args;
    if (name !== "answer" || id === undefined || flag !== "--text" || text === undefined || text.trim() === "" || rest.length > 0) {
      context.stderr('usage: fx question answer <Q-id> --text "<answer>" [--json]\n');
      return EXIT.usage;
    }
    const root = await factoryRoot(context);
    if (root === undefined) return EXIT.usage;
    const failures = await withQuestionsLock(root, async (): Promise<readonly Problem[]> => {
      const questions = await readQuestions(root);
      const check = checkAnswerable(questions, id);
      if (!check.ok) return [problem(check.code, check.message, 1)];
      const asked = questions.find((item) => item["record"] === "question" && item["id"] === id);
      const need = asked?.["topic"] === "need";
      if (need) {
        const refused = await addToNeed(root, String(asked["target"]), text);
        if (refused.length > 0) return refused;
      }
      const by = (await git(["config", "user.name"], root)).stdout.trim();
      const level = readProjectLevel((await nodeFs.readText(join(root, ".factory", "project.yaml"))) ?? "") ?? "L0";
      await appendRecord(join(root, QUESTIONS_FILE), { record: "answer", at: new Date().toISOString(), level, id, by: by === "" ? "unknown" : by, ...(need ? { actor: "user" } : {}), text });
      return [];
    });
    if (failures.length > 0) {
      if (json) context.stdout(JSON.stringify({ ok: false, problems: failures }) + "\n");
      else context.stderr(failures.map((item) => `${item.code} ${item.message}\n`).join(""));
      return EXIT.problems;
    }
    if (json) context.stdout(JSON.stringify({ ok: true, id }) + "\n");
    else context.stdout(`answered ${id}\n`);
    return EXIT.ok;
  },
};
