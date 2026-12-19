import type { Decision, DossierQuestion } from "../spec/dossier.ts";

export const DESIGN_MAX_TURNS = 6;
export const ASK_PROMPT = "answer (Enter takes the recommended answer): ";
export const GATE_REASON = "dossier written by the designer";

/** The lines of a question for the person: its title line and every field the design requires. Pure. */
export function renderQuestion(question: DossierQuestion): string[] {
  return [
    `${question.id} (${question.blocking ? "blocking" : "non-blocking"}) ${question.title}`,
    question.question,
    `blocks: ${question.blocks}`,
    `recommended: ${question.recommended}`,
    `why: ${question.why}`,
    `rules: ${question.rules.length === 0 ? "none" : question.rules.join(", ")}`,
  ];
}

/** One line: the blanks and line breaks of a text become single blanks. */
function oneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/** The answer a typed line gives: the recommended answer for an empty line, the typed text otherwise. Pure. */
export function chooseAnswer(question: DossierQuestion, text: string): { readonly answer: string; readonly source: "typed" | "recommended" } {
  const typed = oneLine(text);
  return typed === "" ? { answer: oneLine(question.recommended), source: "recommended" } : { answer: typed, source: "typed" };
}

export interface AppendAnswerInput {
  readonly request: string;
  /** The current text of `answers.md`, or `undefined` when the file does not exist. */
  readonly text: string | undefined;
  /** The question ID, for example `Q-2`. */
  readonly question: string;
  readonly answer: string;
  readonly source: "typed" | "recommended";
}

/** The text of `answers.md` with the answer added after one blank line. Pure. */
export function appendAnswer(input: AppendAnswerInput): string {
  const entry = [`### ${input.question}`, `Answer: ${oneLine(input.answer)}`, `Source: ${input.source}`].join("\n");
  if (input.text === undefined) {
    return ["---", "format: 1", `request: ${input.request}`, "---", "## Answers", "", entry].join("\n") + "\n";
  }
  return `${input.text.replace(/[\r\n]+$/, "")}\n\n${entry}\n`;
}

function number(id: string): number {
  return Number(id.replace(/^[A-Z]+-/, ""));
}

/** The questions in number order. Pure. */
export function inNumberOrder(questions: readonly DossierQuestion[]): DossierQuestion[] {
  return [...questions].sort((a, b) => number(a.id) - number(b.id));
}

/** The lines for the decisions of the factory that are not in `said`, in file order. Pure. */
export function decidedWithoutYou(decisions: readonly Decision[], said: ReadonlySet<string>): { readonly lines: string[]; readonly ids: string[] } {
  const fresh = decisions.filter((decision) => decision.decidedBy === "factory" && !said.has(decision.id));
  return { lines: fresh.map((decision) => `decided without you: ${decision.id} — ${decision.title}`), ids: fresh.map((decision) => decision.id) };
}

/** The line said after a turn. Pure. */
export function turnLine(request: string, turn: number, open: number): string {
  return `design ${request}: turn ${String(turn)} written, ${String(open)} blocking questions open`;
}

/** The message of a session that ran out of turns with questions open. Pure. */
export function openMessage(request: string, turns: number, open: readonly string[]): string {
  return `${String(turns)} turns ended with ${String(open.length)} blocking questions open (${open.join(", ")}); run fx design ${request} again`;
}
