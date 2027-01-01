import { join } from "node:path";
import { nodeFs } from "../cli/node-fs.ts";
import { readVerdict } from "../gate/verdict.ts";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import { appendRecord, parseJsonLines } from "../state/records.ts";
import { withQuestionsLock } from "../state/questions-lock.ts";
import { appendStep, readSteps } from "../state/steps.ts";
import { readLoopConfig } from "../story/config.ts";
import { designGoesStale, keptNeed, NEED_ITEM, needFingerprint, needQuestion } from "../story/need.ts";
import { needVerdictPrompt } from "../story/prompts.ts";
import { VERDICT_FILE } from "../story/verdict-path.ts";
import { noVerdict, unfinishedRun, usagePause } from "./agent.ts";
import { loadAgentSettings } from "./agent-settings.ts";
import { judgedRequest } from "./judged-request.ts";
import { promptTemplates } from "./prompt-templates.ts";
import { loadPlaybook } from "./red.ts";
import { recorded } from "./util.ts";
import { runVerdict } from "./verdict-file.ts";

const QUESTIONS_FILE = ".factory/state/questions.jsonl";
const ATTEMPTS = 3;

export interface NeedOutcome {
  /** Empty when the Need passed. */
  readonly problems: readonly Problem[];
  readonly asked: boolean;
  /** The `request.md` whose Need has this outcome, when it passed. */
  readonly text?: string;
}

type Judgement =
  | { readonly kind: "verdict"; readonly problems: readonly Problem[]; readonly runId: string }
  | { readonly kind: "invalid" | "stopped"; readonly problems: readonly Problem[] };

function invalid(message: string, path: string = VERDICT_FILE): Judgement {
  return { kind: "invalid", problems: [{ ...problem("VERDICT_INVALID", message, 1), path }] };
}

/** One verifier run on `request.md` alone. */
async function verifyNeed(root: string, request: string, requestText: string, level: string): Promise<Judgement> {
  const agents = await loadAgentSettings(root, new Date().toISOString());
  if (!agents.ok) return invalid(`the agent settings are invalid: ${agents.problems.map((item) => `${item.code} ${item.message}`).join("; ")}`);
  const verifier = await loadPlaybook("verifier", agents.settings["verifier"]);
  if (!verifier.ok) return invalid(`the verifier playbook is invalid: ${verifier.problems.map((item) => item.message).join("; ")}`);
  const requestPath = `.factory/requests/${request}/request.md`;
  const prompt = needVerdictPrompt({ templates: await promptTemplates(), target: request, requestPath, requestText: await judgedRequest(root, request, requestText), item: NEED_ITEM });
  const { path: verdictFile, run, text } = await runVerdict({ root, agent: "verifier", playbook: verifier.body, prompt, workdir: root, readOnlyPaths: [], target: request, step: "verify", attempt: 1, ...verifier.settings });
  const paused = await usagePause({ root, target: request, config: { level } }, () => new Date().toISOString(), run);
  if (paused.length > 0) return { kind: "stopped", problems: paused };
  if (!run.ok) {
    const capped = run.problems.filter((item) => item.code === "COST_CAP_REACHED");
    return capped.length > 0 ? { kind: "stopped", problems: capped } : invalid(`the verifier did not run: ${run.problems.map((item) => item.message).join("; ")}`, verdictFile);
  }
  if (text === undefined) return invalid(noVerdict(run), verdictFile);
  const read = readVerdict(text, [NEED_ITEM]);
  if (read.entries === undefined) return { kind: "invalid", problems: read.problems.map((item) => ({ ...item, path: verdictFile })) };
  const refused = read.entries
    .filter((entry) => entry.verdict === "refuse")
    .map((entry) => ({ ...problem("VERIFIER_REFUSED", `${entry.id}: ${entry.reason ?? ""}`, 1), path: requestPath }));
  const [unfinished] = unfinishedRun(run);
  if (unfinished !== undefined) return invalid(`the verifier did not finish: ${unfinished.message}`, verdictFile);
  return { kind: "verdict", problems: refused, runId: run.runId };
}

async function ask(root: string, request: string, level: string, requestText: string, problems: readonly Problem[], refused: boolean): Promise<void> {
  const stale = designGoesStale(await readSteps(root), request, requestText);
  await withQuestionsLock(root, async () => {
    const path = join(root, QUESTIONS_FILE);
    const questions = parseJsonLines<Record<string, unknown>>((await nodeFs.readText(path)) ?? "");
    const question = needQuestion({ request, problems, refused, stale, questions });
    if (question !== undefined) await appendRecord(path, { record: "question", at: new Date().toISOString(), level, ...question });
  });
}

/** The verdict on the Need before the planner: kept for the same text, else judged and recorded (REQ-076/S-5). */
export async function judgeNeed(root: string, request: string, asks: boolean): Promise<NeedOutcome> {
  const level = readLoopConfig((await nodeFs.readText(join(root, ".factory", "project.yaml"))) ?? "").level;
  const path = `.factory/requests/${request}/request.md`;
  const read = async (): Promise<string> => (await nodeFs.readText(join(root, path))) ?? "";
  const requestText = await read();
  const kept = keptNeed(await readSteps(root), request, requestText);
  let problems: readonly Problem[];
  if (kept !== undefined) {
    problems = (kept.problems ?? []).map((item) => ({ ...item }));
  } else {
    let judgement = await verifyNeed(root, request, requestText, level);
    for (let attempt = 1; attempt < ATTEMPTS && judgement.kind === "invalid"; attempt++) judgement = await verifyNeed(root, request, requestText, level);
    problems = judgement.problems;
    if (judgement.kind !== "verdict") {
      const asked = asks && judgement.kind === "invalid";
      if (asked) await ask(root, request, level, requestText, problems, false);
      return { problems, asked };
    }
    await appendStep(root, {
      at: new Date().toISOString(),
      level,
      target: request,
      step: "need_judged",
      result: problems.length === 0 ? "pass" : "fail",
      run_id: judgement.runId,
      need: needFingerprint(requestText),
      ...(problems.length === 0 ? {} : { problems: problems.map((item) => recorded(item)) }),
    });
  }
  const asked = asks && problems.length > 0;
  if (asked) await ask(root, request, level, requestText, problems, true);
  if (problems.length > 0) return { problems, asked };
  const latest = await read();
  // A Need saved while the verifier ran has no verdict yet.
  if (needFingerprint(latest) !== needFingerprint(requestText)) return judgeNeed(root, request, asks);
  return { problems, asked, text: latest };
}
