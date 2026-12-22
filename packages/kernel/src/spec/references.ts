import { readPlan } from "./architecture.ts";
import { citedList, problem, type Cited } from "./common.ts";
import { parseSpecText, type Problem } from "./read.ts";
import { countSectionHeadings } from "./request-sections.ts";
import { checkRequestSource } from "./request.ts";
import { checkStorySource, type StorySummary } from "./story.ts";

export interface StoryText {
  /** File name in the request's `stories/` folder, for example `S-2.md`. */
  readonly fileName: string;
  readonly text: string;
}

export interface RequestSpecs {
  /** Name of the request folder, for example `REQ-002`. */
  readonly folder: string;
  readonly requestText: string;
  readonly stories: readonly StoryText[];
  readonly ruleIds: ReadonlySet<string>;
  readonly componentIds: ReadonlySet<string>;
  /** The text of the request's `architecture.md`, when it has one. */
  readonly planText?: string;
}

function at(path: string, problems: readonly Problem[]): Problem[] {
  return problems.map((item) => ({ ...item, path }));
}

function unknown(cited: readonly Cited[], known: ReadonlySet<string>, code: string, kind: string): Problem[] {
  return cited.filter((item) => !known.has(item.id)).map((item) => problem(code, `unknown ${kind} ${item.id}`, item.line));
}

function storyNumber(id: string): number {
  const number = Number(id.slice(2));
  return Number.isInteger(number) ? number : Number.MAX_SAFE_INTEGER;
}

export interface Cycle {
  readonly story: string;
  readonly line: number;
  readonly path: readonly string[];
}

/** A story with the stories it depends on, for the cycle search. */
export interface Dependent {
  readonly id: string;
  readonly dependsOn: readonly Cited[];
}

/** Each dependency cycle once, reported on the story that closes it. */
export function findCycles(stories: readonly Dependent[]): Cycle[] {
  const byId = new Map(stories.map((story) => [story.id, story]));
  const state = new Map<string, "active" | "done">();
  const stack: string[] = [];
  const cycles: Cycle[] = [];
  const visit = (story: Dependent): void => {
    state.set(story.id, "active");
    stack.push(story.id);
    for (const dependency of story.dependsOn) {
      const target = byId.get(dependency.id);
      if (target === undefined) continue;
      const seen = state.get(target.id);
      if (seen === "active") {
        const path = [...stack.slice(stack.indexOf(target.id)), target.id];
        cycles.push({ story: story.id, line: dependency.line, path });
      } else if (seen === undefined) {
        visit(target);
      }
    }
    stack.pop();
    state.set(story.id, "done");
  };
  for (const story of stories) {
    if (!state.has(story.id)) visit(story);
  }
  return cycles;
}

function sameSet(a: readonly string[], b: readonly string[]): boolean {
  return a.every((item) => b.includes(item)) && b.every((item) => a.includes(item));
}

/** The lines of a story file's `predicted_files` entries, each with its path. */
function predictedFiles(text: string): { path: string; line: number }[] {
  const read = parseSpecText(text);
  const listed = read.ok ? read.file.frontMatter["predicted_files"] : undefined;
  if (!Array.isArray(listed)) return [];
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const key = lines.findIndex((line) => line.startsWith("predicted_files:")) + 1;
  return listed
    .filter((item): item is string => typeof item === "string")
    .map((path) => {
      const found = lines.findIndex((line, index) => index >= key && line.trim().replace(/^-\s*/, "").replace(/^["']|["']$/g, "") === path && line.trim().startsWith("-"));
      return { path, line: found === -1 ? Math.max(key, 1) : found + 1 };
    });
}

/** The stories against the plan: the same stories, components and dependencies, and files among the plan's. */
function planProblems(planText: string, stories: readonly StoryText[], summaries: ReadonlyMap<string, StorySummary>): Problem[] {
  const plan = readPlan(planText);
  const problems: Problem[] = [];
  const files = new Map(stories.map((story) => [story.fileName.replace(/\.md$/, ""), story]));
  const planned = new Set(plan.stories.map((story) => story.id));
  const at = (path: string, code: string, message: string, line: number): void => {
    problems.push({ ...problem(code, message, line), path });
  };
  for (const item of plan.stories) {
    const file = files.get(item.id);
    if (file === undefined) {
      at("architecture.md", "PLAN_STORY_MISSING", `${item.id} is planned but has no story file`, item.line);
      continue;
    }
    const path = `stories/${file.fileName}`;
    const summary = summaries.get(item.id);
    if (summary?.component !== undefined && summary.component.id !== item.component) {
      at(path, "PLAN_COMPONENT_MISMATCH", `${item.id} is of component ${summary.component.id}; architecture.md plans ${item.component ?? "none"}`, summary.component.line);
    }
    if (summary !== undefined && !sameSet(summary.dependsOn.map((cited) => cited.id), item.dependsOn)) {
      const line = summary.dependsOn[0]?.line ?? 1;
      at(path, "PLAN_DEPENDS_MISMATCH", `${item.id} depends on ${summary.dependsOn.map((cited) => cited.id).join(", ") || "none"}; architecture.md plans ${item.dependsOn.join(", ") || "none"}`, line);
    }
    for (const entry of predictedFiles(file.text).filter((listed) => !item.files.includes(listed.path))) {
      at(path, "PLAN_FILES_OUTSIDE", `${item.id} predicts ${entry.path}, which architecture.md does not list for it`, entry.line);
    }
  }
  for (const story of stories) {
    const id = story.fileName.replace(/\.md$/, "");
    if (!planned.has(id)) at(`stories/${story.fileName}`, "PLAN_STORY_UNPLANNED", `${id} is not in architecture.md`, 1);
  }
  return problems;
}

function citedSections(storyText: string): Cited[] {
  const read = parseSpecText(storyText);
  return read.ok ? citedList(read.file, "request_sections") : [];
}

function sectionProblems(cited: readonly Cited[], requestText: string): Problem[] {
  // A request that does not parse already has its own problem; its headings cannot be told.
  if (!parseSpecText(requestText).ok) return [];
  return cited.flatMap((section): Problem[] => {
    const count = countSectionHeadings(requestText, section.id);
    if (count === 0) return [problem("REQUEST_SECTION_UNKNOWN", `request section "${section.id}" is not a ## heading of request.md`, section.line)];
    if (count > 1) return [problem("REQUEST_SECTION_AMBIGUOUS", `request section "${section.id}" is a ## heading of request.md more than once`, section.line)];
    return [];
  });
}

/**
 * Checks one request folder: the request, each story, and the references between them and to rules and
 * components. Pure. Each problem's `path` is relative to the request folder.
 */
export function checkRequestSpecs(specs: RequestSpecs): Problem[] {
  const request = checkRequestSource({
    folder: specs.folder,
    text: specs.requestText,
    storyFiles: specs.stories.map((story) => story.fileName),
  });
  const problems = at("request.md", [
    ...request.problems,
    ...unknown(request.summary?.rules ?? [], specs.ruleIds, "RULE_UNKNOWN", "rule"),
    ...unknown(request.summary?.components ?? [], specs.componentIds, "COMPONENT_UNKNOWN", "component"),
  ]);
  const storyIds = new Set(specs.stories.map((story) => story.fileName.replace(/\.md$/, "")));
  const summaries: StorySummary[] = [];
  const paths = new Map<string, string>();
  const byId = new Map<string, StorySummary>();
  const ordered = [...specs.stories].sort(
    (a, b) => storyNumber(a.fileName.replace(/\.md$/, "")) - storyNumber(b.fileName.replace(/\.md$/, "")),
  );
  for (const story of ordered) {
    const path = `stories/${story.fileName}`;
    const result = checkStorySource({ fileName: story.fileName, requestFolder: specs.folder, text: story.text });
    const summary = result.summary;
    const references =
      summary === undefined
        ? []
        : [
            ...unknown(summary.component === undefined ? [] : [summary.component], specs.componentIds, "COMPONENT_UNKNOWN", "component"),
            ...unknown(summary.rules, specs.ruleIds, "RULE_UNKNOWN", "rule"),
            ...sectionProblems(citedSections(story.text), specs.requestText),
            ...unknown(summary.dependsOn, storyIds, "DEPENDENCY_UNKNOWN", "story"),
          ];
    problems.push(...at(path, [...result.problems, ...references]));
    if (summary !== undefined) {
      summaries.push(summary);
      paths.set(summary.id, path);
      byId.set(story.fileName.replace(/\.md$/, ""), summary);
    }
  }
  for (const cycle of findCycles(summaries)) {
    const message = `dependency cycle: ${cycle.path.join(" → ")}`;
    problems.push({ ...problem("DEPENDENCY_CYCLE", message, cycle.line), path: paths.get(cycle.story) ?? "" });
  }
  if (specs.planText !== undefined && specs.stories.length > 0) problems.push(...planProblems(specs.planText, ordered, byId));
  return problems;
}
