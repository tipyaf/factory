import { checkChecklistText } from "../gate/checklist.ts";
import { findSection, problem } from "../spec/common.ts";
import { dossierField, readDossier } from "../spec/dossier.ts";
import { checkRequestSource } from "../spec/request.ts";
import { parseSpecText, type Problem, type SpecFile } from "../spec/read.ts";
import { neutralise, render, ruleSections, type PromptTemplates } from "./prompts.ts";
import type { StagePolicy } from "./spec-stage.ts";

/** What the designer may leave in the request folder; `request.md` and `dossier/answers.md` are staged to prove them unchanged, never copied. */
export const DESIGNER_POLICY: StagePolicy = {
  label: "designer",
  code: "DESIGN_WRITE",
  accepts: (path) =>
    path === "request.md" || path === "dossier/answers.md" || path === "dossier/domain.md" || path === "dossier/decisions.md" || path === "dossier/questions.md" || path === "checklists/design.yaml",
};

export interface DesignerPlanInput {
  readonly request: string;
  /** The text of `request.md`, or undefined when the file is absent. */
  readonly requestText: string | undefined;
  /** The files already in the request folder, each as `<folder>/<name>`. */
  readonly existing: readonly string[];
  /** Whether the dossier's readiness is `{ ready: true }`. */
  readonly validated: boolean;
}

export interface DesignerPlan {
  readonly problems: readonly Problem[];
}

const STORIES_MISSING = "missing section `Stories`";
const TYPES = ["feature", "improvement", "bug"];

function requestPath(request: string): string {
  return `.factory/requests/${request}/request.md`;
}

function hasText(file: SpecFile, title: string): boolean {
  const section = findSection(file, title);
  return section === undefined || section.lines.some((line) => line.trim() !== "");
}

function isOwn(name: string): boolean {
  return name.startsWith("dossier/") || name === "checklists/design.yaml";
}

/** Whether a design turn may run on the request; each reason it may not is a problem (REQ-032/S-5). Pure. */
export function designerPlan(input: DesignerPlanInput): DesignerPlan {
  const { request, requestText, existing } = input;
  if (requestText === undefined) {
    return { problems: [problem("DESIGN_WRITE_REQUEST_MISSING", `${requestPath(request)} not found`, 1)] };
  }
  const read = parseSpecText(requestText);
  const type = read.ok ? read.file.frontMatter["type"] : undefined;
  if (type !== undefined && (typeof type !== "string" || !TYPES.includes(type))) {
    return { problems: [problem("DESIGN_WRITE_TYPE", `${request} is of type ${typeof type === "string" ? type : JSON.stringify(type)}; the design session takes feature, improvement and bug requests`, 1)] };
  }
  if (input.validated) {
    return { problems: [problem("DESIGN_WRITE_VALIDATED", `the dossier of ${request} is validated; change it by hand, then run fx spec amend`, 1)] };
  }
  const later = existing.filter((name) => !isOwn(name));
  if (later.length > 0) {
    return { problems: [problem("DESIGN_WRITE_LATER_EXIST", `${request} already has ${[...later].sort().join(", ")}; the design stage comes first`, 1)] };
  }
  const path = requestPath(request);
  const checked = checkRequestSource({ folder: request, text: requestText, storyFiles: [] });
  const problems: Problem[] = checked.problems
    .filter((item) => !(item.code === "SECTION_MISSING" && item.message === STORIES_MISSING))
    .map((item) => ({ ...problem("DESIGN_WRITE_REQUEST_INVALID", item.message, item.line), path }));
  if (read.ok) {
    for (const title of ["Need", "Scope"]) {
      if (!hasText(read.file, title)) problems.push({ ...problem("DESIGN_WRITE_REQUEST_INVALID", `section \`${title}\` has no text`, findSection(read.file, title)?.heading ?? 1), path });
    }
  }
  return { problems };
}

/** The paths the designer may change. */
export function designerWritablePaths(request: string): string[] {
  const base = `.factory/requests/${request}`;
  return [`${base}/dossier/domain.md`, `${base}/dossier/decisions.md`, `${base}/dossier/questions.md`, `${base}/checklists/design.yaml`];
}

export interface DesignerPromptInput {
  readonly templates: PromptTemplates;
  readonly request: string;
  readonly requestText: string;
  readonly turn: number;
  readonly components: readonly { readonly id: string; readonly path: string }[];
  readonly rules: readonly { readonly id: string; readonly path: string; readonly text: string }[];
  readonly specFormatPath: string;
  readonly writablePaths: readonly string[];
  /** The dossier files that exist, empty or absent when there is none. */
  readonly dossier?: readonly { readonly path: string; readonly text: string }[];
  readonly answers: { readonly path: string; readonly text: string } | undefined;
}

function quote(path: string, text: string): string {
  return `--- BEGIN ${path} ---\n${neutralise(text.trim())}\n--- END ${path} ---`;
}

/** The prompt of a designer turn. Pure. */
export function designerPrompt(input: DesignerPromptInput): string {
  const read = parseSpecText(input.requestText);
  const type = read.ok ? read.file.frontMatter["type"] : undefined;
  const files = [...(input.dossier ?? []), ...(input.answers === undefined ? [] : [input.answers])];
  return render(input.templates, "designer", {
    request: input.request,
    "request-path": `.factory/requests/${input.request}/request.md`,
    "request-text": input.requestText.trim(),
    type: typeof type === "string" ? type : "",
    turn: String(input.turn),
    components: input.components.map((component) => `- ${component.id} (${component.path})`).join("\n"),
    rules: ruleSections(input.rules),
    "spec-format": input.specFormatPath,
    writable: input.writablePaths.map((path) => `- ${path}`).join("\n"),
    dossier: files.length === 0 ? "no dossier yet" : files.map((file) => quote(file.path, file.text)).join("\n\n"),
  });
}

/** A staged design checklist's stage and target, as `CHECKLIST_STAGE` and `CHECKLIST_TARGET` problems. Pure. */
export function designerChecklistProblems(request: string, text: string): Problem[] {
  const checked = checkChecklistText(text);
  const problems = [...checked.problems];
  if (checked.checklist !== undefined) {
    if (checked.checklist.stage !== "design") problems.push(problem("CHECKLIST_STAGE", `stage is ${checked.checklist.stage}; the designer's checklist is of stage design`, 1));
    if (checked.checklist.target !== request) problems.push(problem("CHECKLIST_TARGET", `target is ${checked.checklist.target}; the checklist is for ${request}`, 1));
  }
  return problems;
}

interface RawQuestion {
  readonly id: string;
  readonly title: string;
  readonly question: string;
  readonly line: number;
}

/** The questions of a text by their heading and first `Question` field, read as the dossier checker reads it, whatever else their blocks hold. Pure. */
function rawQuestions(text: string): RawQuestion[] {
  const found: { id: string; title: string; question: string; line: number }[] = [];
  text.split(/\r?\n/).forEach((row, index) => {
    const heading = /^###\s+Q-(\d+) — (\S.*)$/.exec(row);
    if (heading !== null) {
      found.push({ id: `Q-${String(Number(heading[1]))}`, title: (heading[2] ?? "").trim(), question: "", line: index + 1 });
      return;
    }
    const field = dossierField(row);
    const last = found.at(-1);
    if (field?.name === "Question" && last !== undefined && last.question === "") last.question = field.value;
  });
  return found;
}

/** The questions the main checkout's answers answer whose heading or `Question` line the staged questions change. Pure. */
export function answeredChanged(input: { readonly answers: string | undefined; readonly before: string | undefined; readonly after: string }): Problem[] {
  if (input.answers === undefined || input.before === undefined) return [];
  const answered = new Set(readDossier({ domain: undefined, decisions: undefined, questions: undefined, answers: input.answers }).answers.map((answer) => answer.question));
  const was = rawQuestions(input.before);
  const now = rawQuestions(input.after);
  const problems: Problem[] = [];
  for (const old of was.filter((question) => answered.has(question.id))) {
    const current = now.find((question) => question.id === old.id);
    if (current !== undefined && (current.title !== old.title || current.question !== old.question)) {
      problems.push(problem("DESIGN_WRITE_ANSWERED_CHANGED", `${old.id} has an answer; its heading and its Question line cannot change`, current.line));
    }
  }
  return problems;
}
