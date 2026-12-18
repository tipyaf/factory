import { checkFormat, checkKeys, checkSections, findSection, hasKey, keyLine, problem, type Cited } from "./common.ts";
import { parseSpecText, type Problem, type SpecFile } from "./read.ts";
import { findCycles } from "./references.ts";

/** A need of a request: a top-level list item of its `Scope` section. */
export interface Need {
  readonly id: string;
  readonly text: string;
  readonly line: number;
}

export interface BreakdownStory {
  readonly id: string;
  readonly title: string;
  readonly component: string | undefined;
  readonly dependsOn: readonly string[];
  readonly needs: readonly string[];
  readonly line: number;
}

export interface Breakdown {
  readonly stories: readonly BreakdownStory[];
}

export interface BreakdownInput {
  /** The request's folder name. */
  readonly folder: string;
  readonly text: string;
  readonly requestText: string;
  readonly componentIds: ReadonlySet<string>;
}

const ITEM = /^[-*] (.*)$/;
const STORY_HEADING = /^S-([1-9]\d*)[ \t]+—(?:[ \t]+(.*))?$/;
const FIELD = /^(Component|Depends on|Needs):(.*)$/;
const NEED_ID = /^N-\d+$/;
const MAX_STORIES = 8;
const TEXT_CUT = 60;

/** The needs of a request, numbered in file order. Pure. */
export function scopeNeeds(requestText: string): Need[] {
  const read = parseSpecText(requestText);
  if (!read.ok) return [];
  const section = findSection(read.file, "Scope");
  if (section === undefined) return [];
  const needs: Need[] = [];
  section.lines.forEach((line, index) => {
    const item = ITEM.exec(line);
    if (item?.[1] === undefined) return;
    needs.push({ id: `N-${String(needs.length + 1)}`, text: item[1].trim(), line: section.startLine + index });
  });
  return needs;
}

interface FieldValue {
  readonly line: number;
  readonly value: string;
}

interface ParsedStory {
  readonly story: BreakdownStory;
  readonly number: number;
  readonly fields: Readonly<Record<string, readonly FieldValue[]>>;
}

interface Parsed {
  readonly file: SpecFile;
  readonly storiesLine: number | undefined;
  readonly sectionLines: readonly string[];
  readonly parsed: readonly ParsedStory[];
  /** Level-3 headings of the section that are not a story heading. */
  readonly badHeadings: readonly number[];
}

function list(value: string): string[] {
  const trimmed = value.trim();
  if (trimmed === "" || trimmed === "none") return [];
  return trimmed.split(",").map((item) => item.trim()).filter((item) => item !== "");
}

/** A `Needs` value keeps every item, so that `none` or an empty item is reported, not dropped. */
function needList(value: string): string[] {
  const trimmed = value.trim();
  if (trimmed === "") return [];
  return trimmed.split(",").map((item) => item.trim());
}

function parseStories(file: SpecFile): Parsed {
  const section = findSection(file, "Stories");
  if (section === undefined) return { file, storiesLine: undefined, sectionLines: [], parsed: [], badHeadings: [] };
  const end = section.startLine + section.lines.length;
  const headings = file.headings.filter((heading) => heading.level === 3 && heading.line >= section.startLine && heading.line < end);
  const parsed: ParsedStory[] = [];
  const badHeadings: number[] = [];
  headings.forEach((heading, index) => {
    const match = STORY_HEADING.exec(heading.text);
    const title = match?.[2]?.trim() ?? "";
    if (match?.[1] === undefined || title === "") {
      badHeadings.push(heading.line);
      return;
    }
    const stop = headings[index + 1]?.line ?? end;
    const fields: Record<string, FieldValue[]> = {};
    for (let line = heading.line + 1; line < stop; line++) {
      const found = FIELD.exec(file.lines[line - 1] ?? "");
      if (found?.[1] === undefined) continue;
      (fields[found[1]] ??= []).push({ line, value: (found[2] ?? "").trim() });
    }
    const component = fields["Component"]?.[0]?.value;
    const story: BreakdownStory = {
      id: `S-${match[1]}`,
      title,
      component: component === undefined || component === "" ? undefined : component,
      dependsOn: list(fields["Depends on"]?.[0]?.value ?? ""),
      needs: needList(fields["Needs"]?.[0]?.value ?? ""),
      line: heading.line,
    };
    parsed.push({ story, number: Number(match[1]), fields });
  });
  return { file, storiesLine: section.heading, sectionLines: section.lines, parsed, badHeadings };
}

/** The stories of a breakdown as far as the text could be read. Pure. */
export function readBreakdown(text: string): Breakdown {
  const read = parseSpecText(text);
  if (!read.ok) {
    const lines = text.replace(/\r\n/g, "\n").split("\n");
    const closing = lines.indexOf("---", 1);
    if (lines[0] !== "---" || closing === -1) return { stories: [] };
    const blanked = [...lines.slice(0, 1), ...lines.slice(1, closing).map((_, index) => (index === 0 ? "format: 1" : "")), ...lines.slice(closing)];
    const body = parseSpecText(blanked.join("\n"));
    return body.ok ? { stories: parseStories(body.file).parsed.map((item) => item.story) } : { stories: [] };
  }
  return { stories: parseStories(read.file).parsed.map((item) => item.story) };
}

function frontMatterProblems(file: SpecFile, folder: string): Problem[] {
  const problems = [...checkKeys(file, { required: ["format", "request"], optional: [] }), ...checkFormat(file)];
  const request = file.frontMatter["request"];
  if (hasKey(file, "request") && request !== folder) {
    problems.push(problem("REQUEST_MISMATCH", `request is ${String(request)} but the folder is ${folder}`, keyLine(file, "request")));
  }
  return problems;
}

function storyProblems(item: ParsedStory, input: BreakdownInput): Problem[] {
  const problems: Problem[] = [];
  const { story, fields } = item;
  for (const name of ["Component", "Depends on", "Needs"]) {
    const found = fields[name] ?? [];
    if (found.length === 0) problems.push(problem("BREAKDOWN_STORY_FIELD", `story ${story.id} has no \`${name}\` field`, story.line));
    for (const extra of found.slice(1)) {
      problems.push(problem("BREAKDOWN_STORY_FIELD", `story ${story.id} has \`${name}\` more than once`, extra.line));
    }
    const first = found[0];
    if (first !== undefined && first.value === "") {
      problems.push(problem("BREAKDOWN_STORY_FIELD", `\`${name}\` of ${story.id} has no value`, first.line));
    }
  }
  const component = fields["Component"]?.[0];
  if (story.component !== undefined && component !== undefined && !input.componentIds.has(story.component)) {
    problems.push(problem("COMPONENT_UNKNOWN", `unknown component ${story.component}`, component.line));
  }
  return problems;
}

function mappingProblems(parsed: Parsed, input: BreakdownInput): Problem[] {
  const problems: Problem[] = [];
  const ids = new Set(parsed.parsed.map((item) => item.story.id));
  const needs = scopeNeeds(input.requestText);
  const needIds = new Set(needs.map((need) => need.id));
  const listed = new Set<string>();
  const line = parsed.storiesLine ?? 1;
  for (const item of parsed.parsed) {
    problems.push(...storyProblems(item, input));
    const depends = item.fields["Depends on"]?.[0];
    for (const id of item.story.dependsOn) {
      if (!ids.has(id)) problems.push(problem("DEPENDENCY_UNKNOWN", `unknown story ${id}`, depends?.line ?? item.story.line));
    }
    const needsField = item.fields["Needs"]?.[0];
    const seen = new Set<string>();
    for (const id of item.story.needs) {
      const at = needsField?.line ?? item.story.line;
      if (seen.has(id)) {
        problems.push(problem("BREAKDOWN_STORY_FIELD", `\`Needs\` of ${item.story.id} lists ${id} twice`, at));
        continue;
      }
      seen.add(id);
      if (needs.length > 0 && (!NEED_ID.test(id) || !needIds.has(id))) {
        problems.push(problem("BREAKDOWN_NEED_UNKNOWN", `${id} is not a need of request.md`, at));
      } else listed.add(id);
    }
  }
  const dependents = parsed.parsed.map((item) => ({
    id: item.story.id,
    dependsOn: item.story.dependsOn.map((id): Cited => ({ id, line: item.fields["Depends on"]?.[0]?.line ?? item.story.line })),
  }));
  for (const cycle of findCycles(dependents)) {
    problems.push(problem("DEPENDENCY_CYCLE", `dependency cycle: ${cycle.path.join(" → ")}`, cycle.line));
  }
  if (needs.length === 0) {
    problems.push(problem("BREAKDOWN_NO_SCOPE", "request.md has no list item in Scope to map", line));
  }
  for (const need of needs.filter((item) => !listed.has(item.id))) {
    const text = Array.from(need.text).slice(0, TEXT_CUT).join("");
    problems.push(problem("BREAKDOWN_NEED_UNCOVERED", `${need.id} (${text}) is in no story's Needs`, line));
  }
  return problems;
}

/** Checks the text of a `breakdown.md` against the request. Pure. */
export function checkBreakdown(input: BreakdownInput): Problem[] {
  const read = parseSpecText(input.text);
  const found: Problem[] = [];
  if (!read.ok) found.push(...read.problems);
  else {
    const file = read.file;
    const parsed = parseStories(file);
    found.push(...frontMatterProblems(file, input.folder), ...checkSections(file, { required: ["Stories"], optional: [] }));
    const sections = file.headings.filter((heading) => heading.level === 2 && heading.text === "Stories");
    for (const extra of sections.slice(1)) {
      found.push(problem("SECTION_DUPLICATE", "section `Stories` appears more than once", extra.line));
    }
    if (parsed.storiesLine !== undefined) {
      if (parsed.sectionLines.every((line) => line.trim() === "")) {
        found.push(problem("SECTION_EMPTY", "section `Stories` is empty", parsed.storiesLine));
      } else if (parsed.parsed.length === 0 || parsed.parsed.length > MAX_STORIES) {
        found.push(problem("BREAKDOWN_STORY_COUNT", `the breakdown has ${String(parsed.parsed.length)} stories; it needs 1 to ${String(MAX_STORIES)}`, parsed.storiesLine));
      }
    }
    for (const line of parsed.badHeadings) {
      found.push(problem("BREAKDOWN_STORY_HEADING", "a story heading is `### S-<n> — <title>`", line));
    }
    parsed.parsed.forEach((item, index) => {
      if (item.number !== index + 1) {
        found.push(problem("BREAKDOWN_STORY_NUMBERING", `story ${item.story.id} should be S-${String(index + 1)}`, item.story.line));
      }
    });
    if (parsed.parsed.length > 0) found.push(...mappingProblems(parsed, input));
  }
  return found.map((item) => ({ ...item, path: "breakdown.md" }));
}
