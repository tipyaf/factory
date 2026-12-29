import { fingerprintText } from "../gate/fingerprint.ts";
import { findSection, problem } from "../spec/common.ts";
import { parseSpecText, type Problem } from "../spec/read.ts";
import { answersOf, nextQuestionId } from "./question.ts";
import { needProblems } from "./request-new.ts";
import type { StepRecord } from "./steps.ts";

/** The decisions on the Need of a request: its judgement before the planner and the person's answer (REQ-076/S-5); no I/O. */

export const NEED_ITEM = "need-described";

export type NeedAppend = { readonly text: string; readonly problems: readonly [] } | { readonly text?: undefined; readonly problems: readonly Problem[] };

/** `requestText` with `answer` as the last paragraph of `## Need`; unchanged when the Need already ends with it. */
export function appendNeed(requestText: string, answer: string): NeedAppend {
  const unix = (value: string): string => value.replace(/\r\n?/g, "\n");
  const plain = unix(answer);
  const refused = needProblems(plain);
  if (refused.length > 0) return { problems: refused };
  const read = parseSpecText(requestText);
  const section = read.ok ? findSection(read.file, "Need") : undefined;
  if (section === undefined) return { problems: [problem("NEED_MISSING", "request.md has no `## Need` section", 1)] };
  const body = unix(section.lines.join("\n")).trimEnd();
  const paragraph = plain.trimEnd();
  if (body.trimStart() === paragraph.trimStart() || body.endsWith(`\n\n${paragraph}`)) return { text: requestText, problems: [] };
  const lines = requestText.split("\n");
  const end = section.heading + section.lines.findLastIndex((line) => line.trim() !== "") + 1;
  lines.splice(end, 0, ...(end === section.heading ? [answer] : ["", answer]));
  return { text: lines.join("\n"), problems: [] };
}

/** The fingerprint of the text under `## Need`. */
export function needFingerprint(requestText: string): string {
  const read = parseSpecText(requestText);
  const section = read.ok ? findSection(read.file, "Need") : undefined;
  return fingerprintText(section?.lines.join("\n").trim() ?? "");
}

/** The kept verdict on this text of the Need, if any. */
export function keptNeed(steps: readonly StepRecord[], request: string, requestText: string): StepRecord | undefined {
  const need = needFingerprint(requestText);
  return steps.findLast((record) => record.step === "need_judged" && record.target === request && record.need === need);
}

/** Whether an answer on the Need makes a validated design stale. */
export function designGoesStale(steps: readonly StepRecord[], request: string, requestText: string): boolean {
  const read = parseSpecText(requestText);
  return read.ok && read.file.frontMatter["type"] === "feature" && steps.some((record) => record.target === request && record.step === "design_validated");
}

export const STALE_DESIGN = "Your answer changes the Need, so the design gate and its validation become stale.";

export interface NeedQuestion {
  readonly id: string;
  readonly target: string;
  readonly agent: "kernel";
  readonly stage: "breakdown";
  readonly topic: "need" | "correction";
  readonly question: string;
  readonly recommended: string;
}

export interface NeedQuestionInput {
  readonly request: string;
  readonly problems: readonly Problem[];
  /** The verifier refused the Need; else it gave no valid verdict. */
  readonly refused: boolean;
  readonly stale: boolean;
  readonly questions: readonly Readonly<Record<string, unknown>>[];
}

/** The question on a Need that did not pass; none while an unanswered one already says it. */
export function needQuestion({ request, problems, refused, stale, questions }: NeedQuestionInput): NeedQuestion | undefined {
  const topic = refused ? "need" : "correction";
  const answered = new Set(answersOf(questions).map((answer) => answer.id));
  const head = refused ? `The Need of ${request} is not enough for the planner:` : `The verifier gave no verdict on the Need of ${request}:`;
  const question = [head, ...problems.map((item) => `- ${item.code} ${item.message}`), ...(refused && stale ? [STALE_DESIGN] : [])].join("\n");
  // A new reason is a new question; the messages of a missing verdict vary from run to run, so one of those is enough.
  const open = questions.some(
    (item) =>
      item["record"] === "question" &&
      item["target"] === request &&
      item["stage"] === "breakdown" &&
      item["topic"] === topic &&
      !answered.has(String(item["id"])) &&
      (!refused || item["question"] === question),
  );
  if (open) return undefined;
  return {
    id: nextQuestionId(questions),
    target: request,
    agent: "kernel",
    stage: "breakdown",
    topic,
    question,
    recommended: refused
      ? "Answer this question with what the Need lacks; the kernel adds your answer to the Need word for word, so do not edit `## Need` by hand."
      : "Repair what stops the verifier from writing a valid verdict; then answer this question.",
  };
}
