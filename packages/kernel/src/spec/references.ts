import { problem, type Cited } from "./common.ts";
import type { Problem } from "./read.ts";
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
            ...unknown(summary.dependsOn, storyIds, "DEPENDENCY_UNKNOWN", "story"),
          ];
    problems.push(...at(path, [...result.problems, ...references]));
    if (summary !== undefined) {
      summaries.push(summary);
      paths.set(summary.id, path);
    }
  }
  for (const cycle of findCycles(summaries)) {
    const message = `dependency cycle: ${cycle.path.join(" → ")}`;
    problems.push({ ...problem("DEPENDENCY_CYCLE", message, cycle.line), path: paths.get(cycle.story) ?? "" });
  }
  return problems;
}
