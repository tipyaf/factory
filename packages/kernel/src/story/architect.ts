import { checkChecklistText } from "../gate/checklist.ts";
import { findSection, problem } from "../spec/common.ts";
import { checkRequestSource } from "../spec/request.ts";
import { parseSpecText, type Problem, type SpecFile } from "../spec/read.ts";
import { quoteData, ruleSections, render, type PromptTemplates } from "./prompts.ts";

export interface ArchitectPlanInput {
  readonly request: string;
  /** The text of `request.md`, or undefined when the file is absent. */
  readonly requestText: string | undefined;
  /** The plan and story files already in the request folder, each as `<folder>/<name>`. */
  readonly existing: readonly string[];
  /** The request's `breakdown.md`, when it has one, and whether its gate passes and is still valid. */
  readonly breakdown?: { readonly text: string; readonly gated: boolean };
}

export interface ArchitectPlan {
  readonly problems: readonly Problem[];
}

const STORIES_MISSING = "missing section `Stories`";

function requestPath(request: string): string {
  return `.factory/requests/${request}/request.md`;
}

function hasText(file: SpecFile, title: string): boolean {
  const section = findSection(file, title);
  return section === undefined || section.lines.some((line) => line.trim() !== "");
}

/** Whether `fx spec architect` may run on the request; each reason it may not is a problem (REQ-030/S-5). Pure. */
export function architectPlan(input: ArchitectPlanInput): ArchitectPlan {
  const { request, requestText, existing } = input;
  if (requestText === undefined) {
    return { problems: [problem("ARCH_WRITE_REQUEST_MISSING", `${requestPath(request)} not found`, 1)] };
  }
  const stories = existing.filter((name) => name.startsWith("stories/"));
  const plan = existing.filter((name) => !name.startsWith("stories/"));
  if (plan.length > 0) {
    const names = [...plan].sort().join(", ");
    return { problems: [problem("ARCH_WRITE_EXISTS", `${request} already has plan files (${names}); change them by hand, then run fx spec amend`, 1)] };
  }
  if (stories.length > 0) {
    const names = [...stories].sort().join(", ");
    return { problems: [problem("ARCH_WRITE_STORIES_EXIST", `${request} already has stories (${names}); the plan comes before them`, 1)] };
  }
  const path = requestPath(request);
  const checked = checkRequestSource({ folder: request, text: requestText, storyFiles: [] });
  const problems: Problem[] = checked.problems
    .filter((item) => !(item.code === "SECTION_MISSING" && item.message === STORIES_MISSING))
    .map((item) => ({ ...problem("ARCH_WRITE_REQUEST_INVALID", item.message, item.line), path }));
  const read = parseSpecText(requestText);
  if (read.ok) {
    for (const title of ["Need", "Scope"]) {
      if (!hasText(read.file, title)) problems.push({ ...problem("ARCH_WRITE_REQUEST_INVALID", `section \`${title}\` has no text`, findSection(read.file, title)?.heading ?? 1), path });
    }
  }
  if (input.breakdown !== undefined && !input.breakdown.gated) {
    problems.push(problem("ARCH_WRITE_BREAKDOWN_NOT_GATED", `breakdown.md of ${request} has no passing breakdown gate; run fx gate breakdown ${request}`, 1));
  }
  return { problems };
}

/** The paths the architect may change. */
export function architectWritablePaths(request: string): string[] {
  const base = `.factory/requests/${request}`;
  return [`${base}/architecture.md`, `${base}/adr/P-*.md`, `${base}/checklists/architecture.yaml`];
}

export interface ArchitectPromptInput {
  readonly request: string;
  readonly requestPath: string;
  readonly requestText: string;
  readonly components: Readonly<Record<string, { readonly path: string; readonly businessLogic: readonly string[]; readonly io: readonly string[] }>>;
  readonly rules: readonly { readonly id: string; readonly text: string }[];
  /** The file names of the decisions folder: the ADRs a decision may cite. */
  readonly adrs: readonly string[];
  readonly writablePaths: readonly string[];
  /** The text of the request's gated `breakdown.md`, when it has one. */
  readonly breakdownText?: string;
  readonly templates: PromptTemplates;
}

/** The prompt of an architect run. Pure. */
export function architectPrompt(input: ArchitectPromptInput): string {
  const components = Object.entries(input.components).map(
    ([name, component]) => `- ${name} (${component.path}): business_logic ${component.businessLogic.join(", ") || "(none)"}; io ${component.io.join(", ") || "(none)"}`,
  );
  return render(input.templates, "architect", {
    request: input.request,
    "request-path": input.requestPath,
    "request-text": input.requestText.trim(),
    components: components.join("\n"),
    rules: ruleSections(input.rules),
    adrs: input.adrs.map((name) => `- ${name}`).join("\n"),
    writable: input.writablePaths.map((path) => `- ${path}`).join("\n"),
    breakdown: quoteData("breakdown.md", input.breakdownText ?? ""),
  });
}

function normalised(text: string): string {
  return text.replace(/\r\n?/g, "\n");
}

/** Whether the staged `request.md` differs from the one the run began with; a deleted file (undefined) differs. Pure. */
export function requestChanged(before: string, after: string | undefined): boolean {
  return after === undefined || normalised(before) !== normalised(after);
}

/** A staged architecture checklist's stage and target, as `CHECKLIST_STAGE` and `CHECKLIST_TARGET` problems. Pure. */
export function architectChecklistProblems(request: string, text: string): Problem[] {
  const checked = checkChecklistText(text);
  const problems = [...checked.problems];
  if (checked.checklist !== undefined) {
    if (checked.checklist.stage !== "architecture") problems.push(problem("CHECKLIST_STAGE", `stage is ${checked.checklist.stage}; the architect's checklist is of stage architecture`, 1));
    if (checked.checklist.target !== request) problems.push(problem("CHECKLIST_TARGET", `target is ${checked.checklist.target}; the checklist is for ${request}`, 1));
  }
  return problems;
}
