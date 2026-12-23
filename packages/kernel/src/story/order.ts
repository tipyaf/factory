import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";

export interface OrderedStory {
  /** Story ID like `S-2`. */
  readonly id: string;
  readonly dependsOn: readonly string[];
}

export interface StoryOrder {
  readonly order: readonly string[];
  readonly problems: readonly Problem[];
}

function number(id: string): number {
  return Number(id.replace(/^S-/, ""));
}

function byNumber(a: string, b: string): number {
  return number(a) - number(b);
}

/** The stories each story reaches through its dependencies, restricted to `ids`. */
function reach(start: string, deps: ReadonlyMap<string, readonly string[]>, ids: ReadonlySet<string>): Set<string> {
  const seen = new Set<string>();
  const queue = [start];
  for (let next = queue.pop(); next !== undefined; next = queue.pop()) {
    for (const dep of deps.get(next) ?? []) {
      if (ids.has(dep) && !seen.has(dep)) {
        seen.add(dep);
        queue.push(dep);
      }
    }
  }
  return seen;
}

/** Orders the stories of one request: dependencies first, then the lowest story number. */
export function storyOrder(stories: readonly OrderedStory[]): StoryOrder {
  const known = new Set(stories.map((story) => story.id));
  const problems: Problem[] = [];
  const deps = new Map<string, readonly string[]>();
  for (const story of [...stories].sort((a, b) => byNumber(a.id, b.id))) {
    for (const dep of story.dependsOn) {
      if (!known.has(dep)) problems.push(problem("DEPENDENCY_UNKNOWN", `${story.id} depends on ${dep}, which is not a story of the request`, 1));
    }
    deps.set(story.id, story.dependsOn.filter((dep) => known.has(dep)));
  }

  const order: string[] = [];
  const placed = new Set<string>();
  const waiting = [...deps.keys()];
  for (;;) {
    const ready = waiting.find((id) => !placed.has(id) && (deps.get(id) ?? []).every((dep) => placed.has(dep)));
    if (ready === undefined) break;
    order.push(ready);
    placed.add(ready);
  }

  const left = new Set(waiting.filter((id) => !placed.has(id)));
  const grouped = new Set<string>();
  for (const id of [...left]) {
    if (grouped.has(id) || !reach(id, deps, left).has(id)) continue;
    const cycle = [...left].filter((other) => other === id || (reach(id, deps, left).has(other) && reach(other, deps, left).has(id))).sort(byNumber);
    for (const member of cycle) grouped.add(member);
    problems.push(problem("STORY_CYCLE", `stories depend on each other in a cycle: ${cycle.join(", ")}`, 1));
  }
  return { order, problems };
}

/** The stories that reach a stopped one through their dependencies, in story order, each with the first it reaches. Pure. */
export function blockedStories(stories: readonly OrderedStory[], stopped: readonly string[]): { id: string; after: string }[] {
  const deps = new Map(stories.map((story) => [story.id, story.dependsOn]));
  const ids = new Set(deps.keys());
  return stories.flatMap(({ id }) => {
    if (stopped.includes(id)) return [];
    const reached = reach(id, deps, ids);
    const after = stopped.find((other) => reached.has(other));
    return after === undefined ? [] : [{ id, after }];
  });
}
