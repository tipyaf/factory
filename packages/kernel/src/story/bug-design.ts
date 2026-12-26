import { posix } from "node:path";
import { isUnderGlobs } from "../check/decisions.ts";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import type { ComponentConfig } from "./config.ts";
import type { StepRecord } from "./steps.ts";

export type ScreenSource = "request" | "answer" | "component";

export interface ScreenSkip {
  readonly source: ScreenSource;
  readonly reason: string;
}

export type ScreenDecision =
  | ({ readonly decision: "skip" } & ScreenSkip)
  | { readonly decision: "design"; readonly source: ScreenSource }
  | { readonly decision: "ask" };

export interface ScreenInput {
  /** The request ID of a bug that has no `dossier/`. */
  readonly request: string;
  /** `screens` of the request's front matter. */
  readonly screens?: "changed" | "unchanged";
  /** The components the request names. */
  readonly components: readonly string[];
  readonly declared: Readonly<Record<string, ComponentConfig>>;
  /** The lines of `questions.jsonl`, oldest first. */
  readonly questions: readonly Readonly<Record<string, unknown>>[];
}

/** The IDs of the screen questions of a request, oldest first. */
function screenQuestionIds(request: string, questions: ScreenInput["questions"]): string[] {
  const ownId = new RegExp(`^Q-${request}-[1-9]\\d*$`);
  return questions.flatMap((item) => {
    const id = String(item["id"]);
    const own = item["record"] === "question" && item["agent"] === "kernel" && item["target"] === request && item["blocks"] === "design";
    return own && ownId.test(id) ? [id] : [];
  });
}

function answeredScreenQuestion(input: ScreenInput): { id: string; by: string; text: string } | undefined {
  const { request, questions } = input;
  const answered = screenQuestionIds(request, questions).flatMap((id) => {
    const answer = questions.findLast((other) => other["record"] === "answer" && other["id"] === id);
    return answer === undefined ? [] : [{ id, by: String(answer["by"]), text: String(answer["text"]).trim().toLowerCase() }];
  });
  return answered.at(-1);
}

/** Whether a screen question was answered after a gate refused the request for the doubt. Pure. */
export function answeredSinceRefusal(input: {
  readonly request: string;
  readonly refusal: { readonly at: string; readonly problems: readonly { readonly code: string }[] };
  readonly questions: ScreenInput["questions"];
}): boolean {
  const { request, refusal, questions } = input;
  if (!refusal.problems.some((item) => item.code === "BREAKDOWN_SCREEN_UNKNOWN")) return false;
  const ids = new Set(screenQuestionIds(request, questions));
  return questions.some((item) => item["record"] === "answer" && ids.has(String(item["id"])) && String(item["at"]) > refusal.at);
}

/** Whether a bug's fix goes through design: the request, then the user's answer, then its components. Pure. */
export function screenDecision(input: ScreenInput): ScreenDecision {
  if (input.screens === "changed") return { decision: "design", source: "request" };
  if (input.screens === "unchanged") return { decision: "skip", source: "request", reason: "the request declares that no screen changes" };
  const answer = answeredScreenQuestion(input);
  if (answer?.text === "changed") return { decision: "design", source: "answer" };
  if (answer?.text === "unchanged") return { decision: "skip", source: "answer", reason: `answer of ${answer.by} to ${answer.id}: no screen changes` };
  if (input.components.length > 0 && input.components.every((id) => input.declared[id]?.hasScreens === false)) {
    return { decision: "skip", source: "component", reason: "no component of the request has a screen" };
  }
  return { decision: "ask" };
}

/** The screen decision of a request from its front matter; none for anything but a bug with no dossier. Pure. */
export function requestScreen(input: {
  readonly request: string;
  readonly front: Readonly<Record<string, unknown>>;
  readonly dossier: boolean;
  readonly declared: Readonly<Record<string, ComponentConfig>>;
  readonly questions: ScreenInput["questions"];
}): ScreenDecision | undefined {
  const { request, front, dossier, declared, questions } = input;
  if (front["type"] !== "bug" || dossier) return undefined;
  const screens = front["screens"];
  const components = Array.isArray(front["components"]) ? front["components"].filter((item): item is string => typeof item === "string") : [];
  return screenDecision({ request, ...(screens === "changed" || screens === "unchanged" ? { screens } : {}), components, declared, questions });
}

/** The screen question to append; none unless the decision is `ask` and every screen question of the request is answered. Pure. */
export function screenQuestion(input: {
  readonly request: string;
  readonly decision: ScreenDecision | undefined;
  readonly questions: ScreenInput["questions"];
  readonly at: string;
  readonly level: string;
}): Record<string, string> | undefined {
  const { request, decision, questions, at, level } = input;
  if (decision?.decision !== "ask") return undefined;
  const asked = screenQuestionIds(request, questions);
  const answered = new Set(questions.filter((item) => item["record"] === "answer").map((item) => String(item["id"])));
  if (asked.some((id) => !answered.has(id))) return undefined;
  return {
    record: "question",
    at,
    level,
    id: `Q-${request}-${String(asked.length + 1)}`,
    target: request,
    agent: "kernel",
    blocks: "design",
    question: `Does the bug of ${request} change a screen? Answer changed or unchanged.`,
    recommended: "changed",
    why: "nothing says whether the bug changes a screen, and a design session is the safe answer",
  };
}

/** Why the breakdown gate refuses a bug on this decision; undefined when it goes on. Pure. */
export function screenRefusal(request: string, decision: ScreenDecision): Problem | undefined {
  if (decision.decision === "design") {
    return problem("BREAKDOWN_DESIGN_NOT_VALIDATED", `${request} changes a screen and has no validated design; run fx design ${request}`, 1);
  }
  if (decision.decision === "ask") {
    const message = `nothing says whether ${request} changes a screen; set \`screens: changed\` or \`screens: unchanged\` in request.md, or answer the screen question of the request`;
    return problem("BREAKDOWN_SCREEN_UNKNOWN", message, 1);
  }
  return undefined;
}

/** Why `fx spec breakdown` refuses a bug before anything else: the gate's reason, under the command's code. Pure. */
export function breakdownWriteRefusal(request: string, decision: ScreenDecision | undefined): Problem | undefined {
  const refusal = decision === undefined ? undefined : screenRefusal(request, decision);
  if (refusal === undefined) return undefined;
  return { ...refusal, code: refusal.code.replace("BREAKDOWN_", "BREAKDOWN_WRITE_"), path: `.factory/requests/${request}/request.md` };
}

// Rooted, so that every spelling of a path, the root component `.` included, compares alike.
const rooted = (path: string): string => posix.join("/", path).replace(/\/$/, "");

/** `SCREEN_FILE_PREDICTED` when a story predicts a file under the screen paths of a declared component. Pure. */
export function screenFileProblem(input: {
  readonly request: string;
  readonly story: string;
  readonly predictedFiles: readonly string[];
  readonly declared: Readonly<Record<string, ComponentConfig>>;
}): Problem | undefined {
  const { request, story, predictedFiles, declared } = input;
  for (const file of predictedFiles) {
    const found = Object.entries(declared).find(([, component]) => isUnderGlobs(rooted(file), rooted(component.path), component.screenPaths ?? []));
    if (found === undefined) continue;
    const message = `${story} predicts \`${file}\`, a screen file of component \`${found[0]}\`: correct \`predicted_files\`; or, if the bug changes a screen, set \`screens: changed\` in request.md, move aside breakdown.md, architecture.md, adr/, stories/ and the checklists of design, breakdown and architecture, and run fx design ${request}`;
    return problem("SCREEN_FILE_PREDICTED", message, 1);
  }
  return undefined;
}

/** The `design_skipped` record to append; none when the last one of the request says the same. Pure. */
export function skipStep(input: {
  readonly steps: readonly StepRecord[];
  readonly at: string;
  readonly level: string;
  readonly request: string;
  readonly skip: ScreenSkip;
}): StepRecord | undefined {
  const { steps, at, level, request, skip } = input;
  const last = steps.findLast((item) => item.step === "design_skipped" && item.target === request);
  if (last?.reason === skip.reason && last.screen_source === skip.source) return undefined;
  return { at, level, target: request, step: "design_skipped", reason: skip.reason, screen_source: skip.source };
}
