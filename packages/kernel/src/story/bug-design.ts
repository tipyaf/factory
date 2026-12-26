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

function answeredScreenQuestion(input: ScreenInput): { id: string; by: string; text: string } | undefined {
  const { request, questions } = input;
  const ownId = new RegExp(`^Q-${request}-[1-9]\\d*$`);
  const answered = questions.flatMap((item) => {
    const id = String(item["id"]);
    if (item["record"] !== "question" || item["agent"] !== "kernel" || item["target"] !== request || item["blocks"] !== "design" || !ownId.test(id)) return [];
    const answer = questions.findLast((other) => other["record"] === "answer" && other["id"] === id);
    return answer === undefined ? [] : [{ id, by: String(answer["by"]), text: String(answer["text"]).trim().toLowerCase() }];
  });
  return answered.at(-1);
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
