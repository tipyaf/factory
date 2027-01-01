import { findSection, problem } from "../spec/common.ts";
import { parseSpecText, type Problem, type SpecFile } from "../spec/read.ts";
import { checkRequestSource } from "../spec/request.ts";

const STORIES_MISSING = "missing section `Stories`";

export function requestPath(request: string): string {
  return `.factory/requests/${request}/request.md`;
}

/** Whether the section has text; an absent one counts as such, its own problem names it. */
export function hasText(file: SpecFile, title: string): boolean {
  const section = findSection(file, title);
  return section === undefined || section.lines.some((line) => line.trim() !== "");
}

/** What keeps an agent from starting on the text of `request.md`, each as a problem of `code`: the section `Stories` may miss, `Need` and `Scope` need a text. Pure. */
export function requestTextProblems(request: string, text: string, code: string): Problem[] {
  const path = requestPath(request);
  const problems: Problem[] = checkRequestSource({ folder: request, text, storyFiles: [] })
    .problems.filter((item) => !(item.code === "SECTION_MISSING" && item.message === STORIES_MISSING))
    .map((item) => ({ ...problem(code, item.message, item.line), path }));
  const read = parseSpecText(text);
  if (!read.ok) return problems;
  for (const title of ["Need", "Scope"]) {
    if (!hasText(read.file, title)) problems.push({ ...problem(code, `section \`${title}\` has no text`, findSection(read.file, title)?.heading ?? 1), path });
  }
  return problems;
}
