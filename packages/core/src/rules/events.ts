import { targetKind } from "@factory/kernel/src/gate/required-items.ts";
import type { RecordKind } from "./boundary.ts";
import type { Sighting } from "./copy.ts";

export interface CopyEvent {
  readonly project: string;
  readonly kind: RecordKind | "copy";
  readonly record: number | null;
  readonly request: string | null;
  readonly story: string | null;
  readonly at: string;
}

export type MarkedCheckout = { readonly project: string; readonly path: string; readonly mainCommit: string };

export type MarkedSighting = Sighting & { readonly project: string; readonly kind: string; readonly sha256: string };

export interface AddedRecord {
  readonly project: string;
  readonly kind: RecordKind;
  readonly record: number;
  readonly target: string | null;
}

export interface ImportChange {
  readonly reset: boolean;
  readonly events: readonly CopyEvent[];
}

export type NumberedEvent = CopyEvent & { readonly n: number };

const KEPT_NUMBERS = 10_000;

/** One fingerprint per project, whatever the order of the input. */
export function projectMarks({
  checkouts,
  sightings,
}: {
  readonly checkouts: readonly MarkedCheckout[];
  readonly sightings: readonly MarkedSighting[];
}): ReadonlyMap<string, string> {
  const parts = new Map<string, string[]>();
  const add = (project: string, part: readonly (string | number)[]): void => {
    const own = parts.get(project) ?? [];
    own.push(JSON.stringify(part));
    parts.set(project, own);
  };
  for (const { project, path, mainCommit } of checkouts) add(project, ["checkout", path, mainCommit]);
  for (const { project, kind, sha256, checkout, origin, line } of sightings) add(project, ["sighting", kind, sha256, checkout, origin, line]);
  return new Map([...parts].map(([project, own]) => [project, own.sort().join("\n")]));
}

function addedEvent({ project, kind, record, target }: AddedRecord, at: string): CopyEvent {
  const found = target === null ? undefined : targetKind(target);
  const [request = null, story = null] = found === undefined || target === null ? [] : target.split("/");
  return { project, kind, record, request, story, at };
}

export function importEvents({
  first,
  newEpoch,
  at,
  added,
  before,
  after,
}: {
  readonly first: boolean;
  readonly newEpoch: boolean;
  readonly at: string;
  readonly added: readonly AddedRecord[];
  readonly before: ReadonlyMap<string, string>;
  readonly after: ReadonlyMap<string, string>;
}): ImportChange {
  if (first || newEpoch) return { reset: true, events: [] };
  const records = [...added].sort((left, right) => left.record - right.record).map((record) => addedEvent(record, at));
  const changed = [...new Set([...before.keys(), ...after.keys()])]
    .filter((project) => before.get(project) !== after.get(project))
    .sort()
    .map((project): CopyEvent => ({ project, kind: "copy", record: null, request: null, story: null, at }));
  return { reset: false, events: [...records, ...changed] };
}

/** Numbers follow `last`; a reset takes one number so that a reader sees the gap. */
export function numberEvents(last: number, { reset, events }: ImportChange): { last: number; dropThrough: number; rows: NumberedEvent[] } {
  if (reset) return { last: last + 1, dropThrough: last + 1, rows: [] };
  const next = last + events.length;
  const dropThrough = Math.max(0, next - KEPT_NUMBERS);
  const rows = events.map((event, index) => ({ ...event, n: last + index + 1 })).filter(({ n }) => n > dropThrough);
  return { last: next, dropThrough, rows };
}
