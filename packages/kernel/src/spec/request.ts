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
import { parseSpecText, type Problem, type SpecFile } from "./read.ts";

export const REQUEST_ID = /^REQ-\d{3,}$/;
export const REQUEST_TYPES = ["new_app", "feature", "bug", "improvement", "consultation"] as const;
export const SCREENS_VALUES = ["changed", "unchanged"] as const;

const KEYS = { required: ["format", "id", "type", "title", "wave", "components"], optional: ["rules", "screens"] };
const SECTIONS = { required: ["Need", "Scope", "Stories"], optional: ["Out of scope", "Notes"] };
const STORY_ITEM = /^[-*] (S-\d+) — \S.*$/;
const LIST_ITEM = /^[-*] /;

export interface RequestSummary {
  readonly rules: readonly Cited[];
  readonly components: readonly Cited[];
}

export interface RequestCheck {
  readonly problems: readonly Problem[];
  readonly summary?: RequestSummary;
}

export interface RequestSource {
  /** Name of the folder holding `request.md`, for example `REQ-002`. */
  readonly folder: string;
  readonly text: string;
  /** File names found in the request's `stories/` folder. */
  readonly storyFiles: readonly string[];
}

function checkId(file: SpecFile, folder: string): Problem[] {
  const id = file.frontMatter["id"];
  if (id === undefined) return [];
  const line = keyLine(file, "id");
  if (typeof id !== "string" || !REQUEST_ID.test(id)) {
    return [problem("ID_INVALID", "`id` must be `REQ-` followed by at least three digits", line)];
  }
  if (id !== folder) return [problem("ID_MISMATCH", `\`id\` is ${id} but the folder is ${folder}`, line)];
  return [];
}

function checkStoryList(file: SpecFile, storyFiles: readonly string[]): Problem[] {
  const section = findSection(file, "Stories");
  if (section === undefined) return [];
  const problems: Problem[] = [];
  const listed = new Map<string, number>();
  section.lines.forEach((text, index) => {
    if (!LIST_ITEM.test(text)) return;
    const line = section.startLine + index;
    const id = STORY_ITEM.exec(text)?.[1];
    if (id === undefined) problems.push(problem("VALUE_INVALID", "a story item must read `S-<n> — <title>`", line));
    else if (listed.has(id)) problems.push(problem("VALUE_INVALID", `${id} is listed twice`, line));
    else listed.set(id, line);
  });
  const files = new Set(storyFiles.filter((name) => name.endsWith(".md")).map((name) => name.slice(0, -3)));
  for (const [id, line] of listed) {
    if (!files.has(id)) problems.push(problem("STORY_LIST_MISMATCH", `${id} is listed but has no file`, line));
  }
  for (const id of files) {
    if (!listed.has(id)) {
      problems.push(problem("STORY_LIST_MISMATCH", `${id} has a file but is not listed`, section.heading));
    }
  }
  return problems;
}

/** `screens` is a key of a bug only. */
function checkScreens(file: SpecFile): Problem[] {
  const bug = file.frontMatter["type"] === "bug";
  const valid = (value: unknown): boolean => bug && (SCREENS_VALUES as readonly unknown[]).includes(value);
  return checkValue(file, "screens", valid, `${SCREENS_VALUES.join(" or ")}, on a request of type bug only`);
}

/** Checks the text of a `request.md` against format 1. Pure: the caller supplies the folder listing. */
export function checkRequestSource(source: RequestSource): RequestCheck {
  const read = parseSpecText(source.text);
  if (!read.ok) return { problems: read.problems };
  const file = read.file;
  const problems = [
    ...checkKeys(file, KEYS),
    ...checkFormat(file),
    ...checkId(file, source.folder),
    ...checkValue(file, "type", (value) => (REQUEST_TYPES as readonly unknown[]).includes(value), REQUEST_TYPES.join(", ")),
    ...checkValue(file, "title", isNonEmptyString, "a non-empty text"),
    ...checkValue(file, "wave", isNonEmptyString, "a non-empty text"),
    ...checkValue(file, "components", isStringList, "a list of component names"),
    ...checkValue(file, "rules", isStringList, "a list of rule IDs"),
    ...checkScreens(file),
    ...checkSections(file, SECTIONS),
    ...checkStoryList(file, source.storyFiles),
  ];
  return { problems, summary: { rules: citedList(file, "rules"), components: citedList(file, "components") } };
}
