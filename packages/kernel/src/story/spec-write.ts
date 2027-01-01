import type { Demanded } from "./notes-lines.ts";
import { checkChecklistText } from "../gate/checklist.ts";
import { findSection, problem } from "../spec/common.ts";
import { checkRequestSource } from "../spec/request.ts";
import { parseSpecText, type Problem, type SpecFile } from "../spec/read.ts";
import { quoteData, ruleSections, render, type PromptTemplates } from "./prompts.ts";

export interface SpecWritePlanInput {
  readonly request: string;
  /** The text of `request.md`, or undefined when the file is absent. */
  readonly requestText: string | undefined;
  /** The spec files already in the request folder, each as `<folder>/<name>`. */
  readonly existing: readonly string[];
  /** The request's `architecture.md`, when it has one, and whether its `architecture` gate is valid (REQ-030/S-7). */
  readonly plan?: { readonly text: string; readonly gated: boolean };
  /** A correction run of the command that ran the writer: the spec files it wrote are there. */
  readonly correction?: boolean;
}

export interface SpecWritePlan {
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

/** Whether `fx spec write` may run on the request; each reason it may not is a problem (S-5). Pure. */
export function specWritePlan(input: SpecWritePlanInput): SpecWritePlan {
  const { request, requestText, existing } = input;
  if (requestText === undefined) {
    return { problems: [problem("SPEC_WRITE_REQUEST_MISSING", `${requestPath(request)} not found`, 1)] };
  }
  // Its own files are there, `request.md` was checked before the first run, and the amendment runs the architecture gate again.
  if (input.correction === true) return { problems: [] };
  if (existing.length > 0) {
    const names = [...existing].sort().join(", ");
    return { problems: [problem("SPEC_WRITE_EXISTS", `${request} already has spec files (${names}); change them with fx spec amend`, 1)] };
  }
  const path = requestPath(request);
  const checked = checkRequestSource({ folder: request, text: requestText, storyFiles: [] });
  const problems: Problem[] = checked.problems
    .filter((item) => !(item.code === "SECTION_MISSING" && item.message === STORIES_MISSING))
    .map((item) => ({ ...problem("SPEC_WRITE_REQUEST_INVALID", item.message, item.line), path }));
  const read = parseSpecText(requestText);
  if (read.ok) {
    for (const title of ["Need", "Scope"]) {
      if (!hasText(read.file, title)) problems.push({ ...problem("SPEC_WRITE_REQUEST_INVALID", `section \`${title}\` has no text`, findSection(read.file, title)?.heading ?? 1), path });
    }
  }
  if (input.plan !== undefined && !input.plan.gated) {
    problems.push({ ...problem("SPEC_WRITE_PLAN_NOT_GATED", `architecture.md of ${request} has no passing architecture gate; run fx gate architecture ${request}`, 1), path: `.factory/requests/${request}/architecture.md` });
  }
  return { problems };
}

/** The paths the spec writer may change. */
export function specWritablePaths(request: string): string[] {
  const base = `.factory/requests/${request}`;
  return [`${base}/request.md`, `${base}/stories/*.md`, `${base}/checklists/specs-S-*.yaml`, `${base}/checklists/specs.yaml`];
}

export interface SpecWritePromptInput {
  readonly request: string;
  readonly requestPath: string;
  readonly requestText: string;
  readonly components: Readonly<Record<string, { readonly path: string; readonly businessLogic: readonly string[]; readonly io: readonly string[] }>>;
  readonly rules: readonly { readonly id: string; readonly text: string }[];
  readonly writablePaths: readonly string[];
  /** The text of the request's gated `architecture.md`, quoted in the prompt. */
  readonly planText?: string;
  /** The families of `Notes` lines the gates demand; none when absent. */
  readonly demanded?: Demanded;
  /** `specs` is in `gates.verify`. */
  readonly judged?: boolean;
  /** `paths.security_checklist` of the project. */
  readonly checklistPath?: string;
  readonly templates: PromptTemplates;
}

/** The template values on the `Notes` lines the writer is asked for. */
function notesValues(input: SpecWritePromptInput): Record<string, string> {
  const judged = input.judged ?? true;
  const security = judged && input.demanded?.security === true;
  const probe = input.demanded?.probe === true;
  const flag = (value: boolean): string => (value ? "yes" : "");
  return {
    notes: flag(security || probe),
    unchanged: flag(input.demanded !== undefined && !security && !probe),
    security: flag(security),
    probe: flag(probe),
    judged: flag(judged),
    "checklist-path": input.checklistPath ?? "",
  };
}

/** The prompt of a spec writer run. Pure. */
export function specWritePrompt(input: SpecWritePromptInput): string {
  const components = Object.entries(input.components).map(
    ([name, component]) => `- ${name} (${component.path}): business_logic ${component.businessLogic.join(", ") || "(none)"}; io ${component.io.join(", ") || "(none)"}`,
  );
  return render(input.templates, "spec-write", {
    request: input.request,
    "request-path": input.requestPath,
    "request-text": input.requestText.trim(),
    components: components.join("\n"),
    rules: ruleSections(input.rules),
    writable: input.writablePaths.map((path) => `- ${path}`).join("\n"),
    plan: quoteData("architecture.md", input.planText ?? ""),
    ...notesValues(input),
  });
}

const REQUEST_FILE = "request.md";
const OUTSIDE = "outside sections";
const FRONT = "front matter";

function sectionTexts(file: SpecFile): Map<string, string[]> {
  const texts = new Map<string, string[]>();
  const headings = file.headings.filter((heading) => heading.level <= 2);
  headings.forEach((heading, index) => {
    if (heading.level !== 2) return;
    const next = headings[index + 1];
    const end = next === undefined ? file.lines.length : next.line - 1;
    const text = file.lines.slice(heading.line, end).join("\n").trim();
    texts.set(heading.text, [...(texts.get(heading.text) ?? []), text]);
  });
  return texts;
}

function outsideText(file: SpecFile): string {
  const levels = new Map(file.headings.map((heading) => [heading.line, heading.level]));
  const kept: string[] = [];
  let inSection = false;
  for (let number = file.bodyLine; number <= file.lines.length; number += 1) {
    const level = levels.get(number);
    if (level === 2) inSection = true;
    else if (level === 1) {
      inSection = false;
      kept.push(file.lines[number - 1] ?? "");
    } else if (!inSection) kept.push(file.lines[number - 1] ?? "");
  }
  return kept.join("\n").trim();
}

function frontMatterDiffers(before: SpecFile, after: SpecFile): boolean {
  const keys = new Set([...Object.keys(before.frontMatter), ...Object.keys(after.frontMatter)]);
  return [...keys].some((key) => JSON.stringify(before.frontMatter[key]) !== JSON.stringify(after.frontMatter[key]));
}

/** The parts of `request.md` that differ and that the spec writer may not change: all but those of `free`. Pure. */
export function protectedChanges(before: string, after: string | undefined, free: readonly string[] = ["Stories"]): string[] {
  if (after === undefined) return [REQUEST_FILE];
  const was = parseSpecText(before);
  const now = parseSpecText(after);
  if (!was.ok || !now.ok) return [REQUEST_FILE];
  const parts: string[] = [];
  if (frontMatterDiffers(was.file, now.file)) parts.push(FRONT);
  const old = sectionTexts(was.file);
  const next = sectionTexts(now.file);
  const titles = [...old.keys(), ...[...next.keys()].filter((title) => !old.has(title))].filter((title) => !free.includes(title));
  for (const title of titles) {
    if (JSON.stringify(old.get(title)) !== JSON.stringify(next.get(title))) parts.push(title);
  }
  if (outsideText(was.file) !== outsideText(now.file)) parts.push(OUTSIDE);
  return parts;
}

/** A staged checklist's stage and target against the file's name, as `CHECKLIST_STAGE` and `CHECKLIST_TARGET` problems. Pure. */
export function checklistProblems(request: string, name: string, text: string): Problem[] {
  const checked = checkChecklistText(text);
  const problems = [...checked.problems];
  const story = /^specs-S-(\d+)\.yaml$/.exec(name);
  if (story === null && name !== "specs.yaml") problems.push(problem("CHECKLIST_NAME", `${name} is neither specs.yaml nor specs-S-<n>.yaml`, 1));
  const expected = story === null ? request : `${request}/S-${story[1] ?? ""}`;
  if (checked.checklist !== undefined) {
    if (checked.checklist.stage !== "specs") problems.push(problem("CHECKLIST_STAGE", `stage is ${checked.checklist.stage}; the spec writer's checklists are of stage specs`, 1));
    if (checked.checklist.target !== expected) problems.push(problem("CHECKLIST_TARGET", `target is ${checked.checklist.target}; ${name} is for ${expected}`, 1));
  }
  return problems;
}
