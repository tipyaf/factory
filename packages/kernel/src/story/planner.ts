import { checkChecklistText } from "../gate/checklist.ts";
import { findSection, problem } from "../spec/common.ts";
import { scopeNeeds } from "../spec/breakdown.ts";
import { checkRequestSource } from "../spec/request.ts";
import { parseSpecText, type Problem, type SpecFile } from "../spec/read.ts";
import { designReadinessProblem, type DesignReadiness } from "./design.ts";
import { neutralise, ruleSections, render, type PromptTemplates } from "./prompts.ts";
import type { StagePolicy } from "./spec-stage.ts";

/** What the planner may leave in the request folder; `request.md` is staged to prove it unchanged, never copied. */
export const PLANNER_POLICY: StagePolicy = {
  label: "planner",
  code: "BREAKDOWN_WRITE",
  accepts: (path) => path === "request.md" || path === "breakdown.md" || path === "checklists/breakdown.yaml",
};

export interface BreakdownPlanInput {
  readonly request: string;
  /** The text of `request.md`, or undefined when the file is absent. */
  readonly requestText: string | undefined;
  /** The files already in the request folder, each as `<folder>/<name>`. */
  readonly existing: readonly string[];
  /** The readiness of the request's dossier, given when the request has a `dossier` folder (REQ-032/S-7). */
  readonly dossier?: { readonly readiness: DesignReadiness };
}

export interface BreakdownPlan {
  readonly problems: readonly Problem[];
}

const STORIES_MISSING = "missing section `Stories`";
const BREAKDOWN_FILES = ["breakdown.md", "checklists/breakdown.yaml"];

function requestPath(request: string): string {
  return `.factory/requests/${request}/request.md`;
}

function hasText(file: SpecFile, title: string): boolean {
  const section = findSection(file, title);
  return section === undefined || section.lines.some((line) => line.trim() !== "");
}

/** Whether `fx spec breakdown` may run on the request; each reason it may not is a problem (REQ-031/S-4). Pure. */
export function breakdownPlan(input: BreakdownPlanInput): BreakdownPlan {
  const { request, requestText, existing } = input;
  if (requestText === undefined) {
    return { problems: [problem("BREAKDOWN_WRITE_REQUEST_MISSING", `${requestPath(request)} not found`, 1)] };
  }
  const own = existing.filter((name) => BREAKDOWN_FILES.includes(name));
  const later = existing.filter((name) => !BREAKDOWN_FILES.includes(name));
  if (own.length > 0) {
    const names = [...own].sort().join(", ");
    return { problems: [problem("BREAKDOWN_WRITE_EXISTS", `${request} already has breakdown files (${names}); change them by hand, then run fx spec amend`, 1)] };
  }
  if (later.length > 0) {
    const names = [...later].sort().join(", ");
    return { problems: [problem("BREAKDOWN_WRITE_LATER_EXIST", `${request} already has ${names}; the breakdown comes before them`, 1)] };
  }
  const path = requestPath(request);
  const checked = checkRequestSource({ folder: request, text: requestText, storyFiles: [] });
  const problems: Problem[] = checked.problems
    .filter((item) => !(item.code === "SECTION_MISSING" && item.message === STORIES_MISSING))
    .map((item) => ({ ...problem("BREAKDOWN_WRITE_REQUEST_INVALID", item.message, item.line), path }));
  const read = parseSpecText(requestText);
  if (read.ok) {
    for (const title of ["Need", "Scope"]) {
      if (!hasText(read.file, title)) problems.push({ ...problem("BREAKDOWN_WRITE_REQUEST_INVALID", `section \`${title}\` has no text`, findSection(read.file, title)?.heading ?? 1), path });
    }
    if (hasText(read.file, "Scope") && scopeNeeds(requestText).length === 0) {
      problems.push({ ...problem("BREAKDOWN_WRITE_REQUEST_INVALID", "section `Scope` has no list item: the planner has no need to map", findSection(read.file, "Scope")?.heading ?? 1), path });
    }
  }
  const refusal = input.dossier === undefined ? null : designReadinessProblem(request, input.dossier.readiness);
  if (refusal !== null) problems.push({ ...refusal, code: "BREAKDOWN_WRITE_DESIGN_NOT_VALIDATED" });
  return { problems };
}

/** The paths the planner may change. */
export function breakdownWritablePaths(request: string): string[] {
  const base = `.factory/requests/${request}`;
  return [`${base}/breakdown.md`, `${base}/checklists/breakdown.yaml`];
}

export interface BreakdownPromptInput {
  readonly request: string;
  readonly requestPath: string;
  readonly requestText: string;
  readonly components: Readonly<Record<string, { readonly path: string }>>;
  readonly rules: readonly { readonly id: string; readonly text: string }[];
  readonly writablePaths: readonly string[];
  readonly templates: PromptTemplates;
  /** The repository-relative path and text of each dossier file that exists. */
  readonly dossier?: readonly { readonly path: string; readonly text: string }[];
}

function quote(path: string, text: string): string {
  return `--- BEGIN ${path} ---\n${neutralise(text.trim())}\n--- END ${path} ---`;
}

/** The prompt of a planner run. Pure. */
export function breakdownPrompt(input: BreakdownPromptInput): string {
  const components = Object.entries(input.components).map(([name, component]) => `- ${name} (${component.path})`);
  const needs = scopeNeeds(input.requestText).map((need) => `- ${need.id}: ${need.text}`);
  return render(input.templates, "planner", {
    request: input.request,
    "request-path": input.requestPath,
    "request-text": input.requestText.trim(),
    needs: needs.join("\n"),
    components: components.join("\n"),
    rules: ruleSections(input.rules),
    dossier: (input.dossier ?? []).map((file) => quote(file.path, file.text)).join("\n\n"),
    writable: input.writablePaths.map((path) => `- ${path}`).join("\n"),
  });
}

/** A staged breakdown checklist's stage and target, as `CHECKLIST_STAGE` and `CHECKLIST_TARGET` problems. Pure. */
export function breakdownChecklistProblems(request: string, text: string): Problem[] {
  const checked = checkChecklistText(text);
  const problems = [...checked.problems];
  if (checked.checklist !== undefined) {
    if (checked.checklist.stage !== "breakdown") problems.push(problem("CHECKLIST_STAGE", `stage is ${checked.checklist.stage}; the planner's checklist is of stage breakdown`, 1));
    if (checked.checklist.target !== request) problems.push(problem("CHECKLIST_TARGET", `target is ${checked.checklist.target}; the checklist is for ${request}`, 1));
  }
  return problems;
}
