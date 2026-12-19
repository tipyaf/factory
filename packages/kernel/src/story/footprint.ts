import { type OrderedStory, storyOrder } from "./order.ts";
import type { Problem } from "../spec/read.ts";

export interface FootprintStory {
  readonly id: string;
  readonly predictedFiles: readonly string[] | undefined;
}

export type Footprint = { readonly known: true; readonly files: readonly string[] } | { readonly known: false; readonly why: readonly string[] };

export type Overlap =
  | { readonly kind: "unknown"; readonly why: readonly string[] }
  | { readonly kind: "files"; readonly files: readonly string[] }
  | { readonly kind: "none" };

export interface ParallelGroups {
  readonly groups: readonly (readonly string[])[];
  readonly problems: readonly Problem[];
}

const MAX_PATH_LENGTH = 512;
const FORBIDDEN = /[\\*?[\]{}]/;

function hasControl(path: string): boolean {
  for (let i = 0; i < path.length; i++) {
    const code = path.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

function byCodeUnit(a: string, b: string): number {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}

function sortedUnique(values: Iterable<string>): string[] {
  return [...new Set(values)].sort(byCodeUnit);
}

/** The comparison key of a plain repository path, or `undefined` for any other string. */
export function footprintKey(path: string): string | undefined {
  if (path.length === 0 || path.length > MAX_PATH_LENGTH) return undefined;
  if (path.startsWith("/") || FORBIDDEN.test(path) || hasControl(path)) return undefined;
  if (path.split("/").some((segment) => segment === "" || segment === "." || segment === "..")) return undefined;
  return path.normalize("NFC").toLowerCase();
}

/** The files a request is predicted to touch, or why they are not known. */
export function footprintOf(stories: readonly FootprintStory[]): Footprint {
  if (stories.length === 0) return { known: false, why: ["no stories"] };
  const why: string[] = [];
  const files: string[] = [];
  for (const story of stories) {
    const predicted = story.predictedFiles ?? [];
    if (predicted.length === 0) {
      why.push(`${story.id} predicts no files`);
      continue;
    }
    for (const path of predicted) {
      const key = footprintKey(path);
      if (key === undefined) why.push(`${story.id} predicts an odd path: ${path}`);
      else files.push(key);
    }
  }
  if (why.length > 0) return { known: false, why };
  return { known: true, files: sortedUnique(files) };
}

function collides(a: string, b: string): boolean {
  return a === b || b.startsWith(`${a}/`) || a.startsWith(`${b}/`);
}

/** Whether two requests touch the same files; an unknown footprint overlaps everything. */
export function overlapOf(a: Footprint, b: Footprint): Overlap {
  if (!a.known || !b.known) {
    if (!a.known && !b.known) return { kind: "unknown", why: [...a.why.map((w) => `a: ${w}`), ...b.why.map((w) => `b: ${w}`)] };
    return { kind: "unknown", why: a.known ? [...(b as { why: readonly string[] }).why] : [...a.why] };
  }
  const shared: string[] = [];
  for (const left of a.files) {
    for (const right of b.files) {
      if (collides(left, right)) shared.push(left.length >= right.length ? left : right);
    }
  }
  if (shared.length === 0) return { kind: "none" };
  return { kind: "files", files: sortedUnique(shared) };
}

/** The layers of the dependency graph: the stories that could run in parallel. */
export function parallelGroups(stories: readonly OrderedStory[]): ParallelGroups {
  const { order, problems } = storyOrder(stories);
  const dependsOn = new Map(stories.map((story) => [story.id, story.dependsOn]));
  const level = new Map<string, number>();
  const groups: string[][] = [];
  for (const id of order) {
    let layer = 0;
    for (const dep of dependsOn.get(id) ?? []) {
      const depLevel = level.get(dep);
      if (depLevel !== undefined) layer = Math.max(layer, depLevel + 1);
    }
    level.set(id, layer);
    (groups[layer] ??= []).push(id);
  }
  const byNumber = (a: string, b: string): number => Number(a.replace(/^S-/, "")) - Number(b.replace(/^S-/, ""));
  return { groups: groups.map((group) => group.sort(byNumber)), problems };
}
