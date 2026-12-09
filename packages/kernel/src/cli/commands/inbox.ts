import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { git } from "../../git/git.ts";
import { problem } from "../../spec/common.ts";
import { findFactoryRoot, readProjectLevel } from "../../spec/project.ts";
import { appendRecord, OVERRIDES_FILE, parseJsonLines, type OverrideRecord } from "../../state/records.ts";
import { readSteps } from "../../state/steps.ts";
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

const LOCK_WAIT_MS = 10_000;

/** Runs `action` while holding an exclusive lock directory (mkdir is atomic). */
async function withLock<T>(lock: string, action: () => Promise<T>): Promise<T> {
  await mkdir(join(lock, ".."), { recursive: true });
  const deadline = Date.now() + LOCK_WAIT_MS;
  for (;;) {
    try {
      await mkdir(lock);
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST" || Date.now() > deadline) throw error;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }
  try {
    return await action();
  } finally {
    await rm(lock, { recursive: true, force: true });
  }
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
    const failure = await withLock(join(root, ".factory", "state", "questions.lock"), async () => {
      const check = checkAnswerable(await readQuestions(root), id);
      if (!check.ok) return check;
      const by = (await git(["config", "user.name"], root)).stdout.trim();
      const level = readProjectLevel((await nodeFs.readText(join(root, ".factory", "project.yaml"))) ?? "") ?? "L0";
      await appendRecord(join(root, QUESTIONS_FILE), { record: "answer", at: new Date().toISOString(), level, id, by: by === "" ? "unknown" : by, text });
      return undefined;
    });
    if (failure !== undefined) {
      const found = problem(failure.code, failure.message, 1);
      if (json) context.stdout(JSON.stringify({ ok: false, problems: [found] }) + "\n");
      else context.stderr(`${failure.code} ${failure.message}\n`);
      return EXIT.problems;
    }
    if (json) context.stdout(JSON.stringify({ ok: true, id }) + "\n");
    else context.stdout(`answered ${id}\n`);
    return EXIT.ok;
  },
};
