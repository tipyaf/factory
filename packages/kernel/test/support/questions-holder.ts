/**
 * A program: `<checkout> hold|append`. REQ-083/S-1, another kernel process that holds the lock of `questions.jsonl`; it
 * prints `inside` once it holds it. With `hold` it keeps it until it is killed. With `append` it adds the question `Q-1`
 * and lets go as soon as another question is in the file, or else after two seconds.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { withQuestionsLock } from "../../src/state/questions-lock.ts";
import { appendLine } from "./story-repo.ts";

const QUESTIONS = ".factory/state/questions.jsonl";
const [root = "", mode = ""] = process.argv.slice(2);
const file = join(root, QUESTIONS);

await withQuestionsLock(root, async () => {
  console.log("inside");
  if (mode === "hold") await sleep(600_000);
  const end = Date.now() + 2000;
  while (Date.now() < end && !(existsSync(file) && readFileSync(file, "utf8").includes("\n"))) await sleep(20);
  await appendLine(root, QUESTIONS, { record: "question", at: new Date().toISOString(), level: "L1", id: "Q-1", target: "REQ-010/S-2", agent: "kernel", question: "The other one?" });
});
