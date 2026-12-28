import type { RunRecord } from "@factory/kernel/src/measure/record.ts";
import type { RequestFields, StoryFields } from "./boundary.ts";

/** What the spec files of one request say. */
export interface RequestFacts extends RequestFields {
  readonly project: string;
  readonly request: string;
  /** The stack of each component of the project file. */
  readonly stacks: Readonly<Record<string, string>>;
  readonly stories: readonly (StoryFields & { readonly id: string })[];
}

export interface Group {
  readonly project: string;
  readonly type: string;
  readonly step: string;
  readonly agent: string;
  readonly stack: string;
  readonly size: string;
  readonly comparable: boolean;
}

export interface GroupTotals extends Group {
  readonly runs: number;
  readonly cost_computed: number | null;
  readonly cost_unknown: number;
  readonly duration_ms: number | null;
  readonly turns: number | null;
}

const TARGET = /^(REQ-\d{1,9})(?:\/(S-[1-9]\d{0,8}))?$/;
const UNKNOWN = "unknown";

/** The request and, when it names one, the story of a run target; null for any other target. */
export function targetOf(target: string): { readonly request: string; readonly story: string | null } | null {
  const [, request, story] = TARGET.exec(target) ?? [];
  return request === undefined ? null : { request, story: story ?? null };
}

function sum(values: readonly (number | null)[]): number | null {
  const known = values.filter((value) => value !== null);
  return known.length === 0 ? null : known.reduce((total, value) => total + value, 0);
}

/** The sum of a size; unknown when one story lacks it. */
function total(values: readonly (number | null)[]): number | null {
  return values.includes(null) ? null : sum(values);
}

function sizeOf(stories: RequestFacts["stories"]): string {
  const files = total(stories.map((story) => story.files));
  const criteria = total(stories.map((story) => story.criteria));
  if (files === null || criteria === null) return UNKNOWN;
  if (files <= 2 && criteria <= 3) return "S";
  return files <= 4 && criteria <= 5 ? "M" : "L";
}

function stackOf(components: readonly (string | null)[], stacks: RequestFacts["stacks"]): string {
  const found = components.map((name) => (name !== null && Object.hasOwn(stacks, name) ? stacks[name] : undefined));
  if (found.length === 0 || found.includes(undefined)) return UNKNOWN;
  return [...new Set(found)].sort().join("+");
}

export function groupOf({ project, run, requests }: { readonly project: string; readonly run: RunRecord; readonly requests: readonly RequestFacts[] }): Group {
  const target = targetOf(run.target);
  const facts = requests.find((candidate) => candidate.project === project && candidate.request === target?.request);
  const story = target?.story ?? null;
  const stories = facts?.stories.filter((candidate) => story === null || candidate.id === story) ?? [];
  const components = story === null ? (facts?.components ?? []) : stories.map((candidate) => candidate.component);
  const type = facts?.type ?? UNKNOWN;
  const stack = facts === undefined ? UNKNOWN : stackOf(components, facts.stacks);
  const size = sizeOf(stories);
  const comparable = ![type, stack, size].includes(UNKNOWN);
  return { project, type, step: run.step, agent: run.agent, stack, size, comparable };
}

/** The checkouts that the list still names, in its order, which an import does not keep. */
export function listedOrder<C extends { readonly path: string }>(checkouts: readonly C[], listed: readonly string[]): C[] {
  return listed.flatMap((path) => checkouts.filter((checkout) => checkout.path === path));
}

export interface ProjectRuns {
  readonly project: string;
  readonly runs: readonly RunRecord[];
}

export function runsByGroup(projects: readonly ProjectRuns[], requests: readonly RequestFacts[]): { readonly group: Group; readonly runs: RunRecord[] }[] {
  const groups = new Map<string, { group: Group; runs: RunRecord[] }>();
  for (const { project, runs } of projects) {
    for (const run of runs) {
      const group = groupOf({ project, run, requests });
      const key = JSON.stringify(group);
      const held = groups.get(key) ?? { group, runs: [] };
      held.runs.push(run);
      groups.set(key, held);
    }
  }
  return [...groups.values()];
}

export function groupTotals(projects: readonly ProjectRuns[], requests: readonly RequestFacts[]): GroupTotals[] {
  return runsByGroup(projects, requests).map(({ group, runs }) => ({
    ...group,
    runs: runs.length,
    cost_computed: sum(runs.map((run) => run.cost_computed)),
    cost_unknown: runs.filter((run) => run.cost_computed === null).length,
    duration_ms: sum(runs.map((run) => run.duration_ms)),
    turns: sum(runs.map((run) => run.turns)),
  }));
}
