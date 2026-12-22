import {
  checkFormat,
  checkKeys,
  checkSections,
  checkValue,
  citedList,
  findSection,
  isNonEmptyString,
  isStringList,
  keyLine,
  problem,
  type Cited,
} from "./common.ts";
import { checkAcceptanceSection, type Criterion } from "./acceptance.ts";
import { parseSpecText, type Problem, type SpecFile } from "./read.ts";

export const STORY_ID = /^S-[1-9]\d*$/;

const KEYS = {
  required: ["format", "id", "request", "title", "component"],
  optional: ["depends_on", "rules", "predicted_files", "test_budget", "kind", "request_sections"],
};
const SECTIONS = { required: ["Behaviour", "Acceptance criteria"], optional: ["Out of scope", "Notes"] };

export interface StorySummary {
  readonly id: string;
  readonly component?: Cited;
  readonly dependsOn: readonly Cited[];
  readonly rules: readonly Cited[];
  readonly criteria: readonly Criterion[];
}

export interface StoryCheck {
  readonly problems: readonly Problem[];
  readonly summary?: StorySummary;
}

export interface StorySource {
  /** File name, for example `S-2.md`. */
  readonly fileName: string;
  /** Name of the request folder holding the story, for example `REQ-002`. */
  readonly requestFolder: string;
  readonly text: string;
}

function checkId(file: SpecFile, expected: string): Problem[] {
  const id = file.frontMatter["id"];
  if (id === undefined) return [];
  const line = keyLine(file, "id");
  if (typeof id !== "string" || !STORY_ID.test(id)) return [problem("ID_INVALID", "`id` must be `S-<n>`", line)];
  if (id !== expected) return [problem("ID_MISMATCH", `\`id\` is ${id} but the file is ${expected}.md`, line)];
  return [];
}

function checkRequest(file: SpecFile, folder: string): Problem[] {
  const request = file.frontMatter["request"];
  if (request === undefined || request === folder) return [];
  const shown = typeof request === "string" ? request : JSON.stringify(request);
  return [problem("REQUEST_MISMATCH", `\`request\` is ${shown} but the story is in ${folder}`, keyLine(file, "request"))];
}

function isTestBudget(value: unknown): boolean {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const entries = Object.entries(value);
  return (
    entries.length === 1 &&
    entries[0]?.[0] === "max_tests_per_ac" &&
    Number.isInteger(entries[0][1]) &&
    (entries[0][1] as number) > 0
  );
}

export type StoryKind = "code" | "tests";

/** The kind of a story from its front matter value: `tests` or the default `code`. Pure. */
export function storyKind(value: unknown): StoryKind {
  return value === "tests" ? "tests" : "code";
}

function checkKind(file: SpecFile): Problem[] {
  const kind = file.frontMatter["kind"];
  if (kind === undefined || kind === "code" || kind === "tests") return [];
  return [problem("KIND_INVALID", "`kind` must be `code` or `tests`", keyLine(file, "kind"))];
}

function checkBehaviour(file: SpecFile): Problem[] {
  const section = findSection(file, "Behaviour");
  if (section === undefined || section.lines.some((line) => line.trim() !== "")) return [];
  return [problem("SECTION_EMPTY", "section `Behaviour` is empty", section.heading)];
}

function checkCriteria(file: SpecFile): { problems: readonly Problem[]; criteria: readonly Criterion[] } {
  const section = findSection(file, "Acceptance criteria");
  if (section === undefined) return { problems: [], criteria: [] };
  return checkAcceptanceSection(section.lines, section.startLine);
}

function summarize(file: SpecFile, id: string, criteria: readonly Criterion[]): StorySummary {
  const component = file.frontMatter["component"];
  const dependsOn = citedList(file, "depends_on");
  const rules = citedList(file, "rules");
  return isNonEmptyString(component)
    ? { id, component: { id: component, line: keyLine(file, "component") }, dependsOn, rules, criteria }
    : { id, dependsOn, rules, criteria };
}

/** Checks the text of one story file against format 1. Pure. */
export function checkStorySource(source: StorySource): StoryCheck {
  const read = parseSpecText(source.text);
  if (!read.ok) return { problems: read.problems };
  const file = read.file;
  const id = source.fileName.replace(/\.md$/, "");
  const acceptance = checkCriteria(file);
  const problems = [
    ...checkKeys(file, KEYS),
    ...checkFormat(file),
    ...checkId(file, id),
    ...checkRequest(file, source.requestFolder),
    ...checkValue(file, "title", isNonEmptyString, "a non-empty text"),
    ...checkValue(file, "component", isNonEmptyString, "a component name"),
    ...checkValue(file, "depends_on", isStringList, "a list of story IDs"),
    ...checkValue(file, "rules", isStringList, "a list of rule IDs"),
    ...checkValue(file, "request_sections", isStringList, "a list of ## headings of request.md"),
    ...checkValue(file, "predicted_files", isStringList, "a list of paths"),
    ...checkValue(file, "test_budget", isTestBudget, "`{ max_tests_per_ac: <positive integer> }`"),
    ...checkKind(file),
    ...checkSections(file, SECTIONS),
    ...checkBehaviour(file),
    ...acceptance.problems,
  ];
  return { problems, summary: summarize(file, id, acceptance.criteria) };
}
