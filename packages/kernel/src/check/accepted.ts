import { parse } from "yaml";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";

const ESLINT_LIST = "eslint-suppressions.json";
const KNIP_LIST = ".knip-suppressions.json";
const JSCPD_LIST = ".jscpd-baseline.json";

export const ACCEPTED_LISTS = [ESLINT_LIST, KNIP_LIST, JSCPD_LIST] as const;
export const ACCEPTED_REASONS_FILE = ".factory/quality/accepted.yaml";

type ListPath = (typeof ACCEPTED_LISTS)[number];

export interface AcceptedInput {
  readonly base: ReadonlyMap<string, string>;
  readonly head: ReadonlyMap<string, string>;
  readonly reasons: string | undefined;
}

export interface AcceptedResult {
  readonly problems: readonly Problem[];
  readonly starts: readonly { readonly path: string; readonly entries: number }[];
  readonly lists: number;
}

interface Reason {
  readonly list: ListPath;
  readonly entry: string;
  readonly count: number;
  readonly reason: string;
}

const FILE_KEYS = ["accept", "format"].join();
const REASON_KEYS = ["count", "entry", "list", "reason"].join();
const REASON_MIN = 10;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

const hasKeys = (value: Record<string, unknown>, keys: string): boolean => Object.keys(value).sort().join() === keys;

const isCount = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 1;

const isListPath = (value: unknown): value is ListPath => (ACCEPTED_LISTS as readonly unknown[]).includes(value);

type Found = readonly (readonly [string, number])[] | undefined;

function eslintEntries(data: unknown): Found {
  if (!isRecord(data)) return undefined;
  const found: [string, number][] = [];
  for (const [file, rules] of Object.entries(data)) {
    if (!isRecord(rules)) return undefined;
    for (const [rule, value] of Object.entries(rules)) {
      if (!isRecord(value) || !hasKeys(value, "count") || !isCount(value["count"])) return undefined;
      found.push([`${file} ${rule}`, value["count"]]);
    }
  }
  return found;
}

function knipEntries(data: unknown): Found {
  if (!isRecord(data) || !hasKeys(data, "suppressions,version") || data["version"] !== 1 || !isRecord(data["suppressions"])) return undefined;
  const found: [string, number][] = [];
  const pending: [string, unknown][] = Object.entries(data["suppressions"]);
  // A stack rather than recursion: a deeply nested file must not overflow.
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const [entry, value] = next;
    if (!isRecord(value)) return undefined;
    const names = Object.entries(value);
    if (names.length === 0) found.push([entry, 1]);
    for (const [name, below] of names) pending.push([`${entry} ${name}`, below]);
  }
  return found;
}

function jscpdEntries(data: unknown): Found {
  if (!isRecord(data) || !hasKeys(data, "fingerprints,version") || data["version"] !== 2 || !isRecord(data["fingerprints"])) return undefined;
  const found: [string, number][] = [];
  for (const [fingerprint, count] of Object.entries(data["fingerprints"])) {
    if (!isCount(count)) return undefined;
    found.push([fingerprint, count]);
  }
  return found;
}

const FORMS: Readonly<Record<ListPath, (data: unknown) => Found>> = {
  [ESLINT_LIST]: eslintEntries,
  [KNIP_LIST]: knipEntries,
  [JSCPD_LIST]: jscpdEntries,
};

/** The count of each accepted entry of the list at `path`; `undefined` when `text` does not have the form of its tool. */
export function readAcceptedList(path: string, text: string): Map<string, number> | undefined {
  if (!isListPath(path)) return undefined;
  let data: unknown;
  try {
    data = JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
  const found = FORMS[path](data);
  if (found === undefined) return undefined;
  const counts = new Map<string, number>();
  // Names with spaces can join to the same entry: adding their counts keeps a growth visible.
  for (const [entry, count] of found) counts.set(entry, (counts.get(entry) ?? 0) + count);
  return counts;
}

function isReason(item: unknown): item is Reason {
  if (!isRecord(item) || !hasKeys(item, REASON_KEYS)) return false;
  const { list, entry, count, reason } = item;
  return isListPath(list) && typeof entry === "string" && isCount(count) && typeof reason === "string" && reason.trim().length >= REASON_MIN;
}

const reasonKey = (list: string, entry: string): string => JSON.stringify([list, entry]);

/** The reasons by list and entry; `undefined` when the file is not valid. */
function readReasons(text: string): Map<string, Reason> | undefined {
  let data: unknown;
  try {
    data = parse(text) as unknown;
  } catch {
    return undefined;
  }
  if (!isRecord(data) || !hasKeys(data, FILE_KEYS) || data["format"] !== 1 || !Array.isArray(data["accept"])) return undefined;
  const reasons = new Map<string, Reason>();
  for (const item of data["accept"] as unknown[]) {
    if (!isReason(item) || reasons.has(reasonKey(item.list, item.entry))) return undefined;
    reasons.set(reasonKey(item.list, item.entry), item);
  }
  return reasons;
}

const at = (path: string, code: string, message: string): Problem => ({ ...problem(code, message, 1), path });

/** What the lists of the head accept beyond those of the base without a reason, and the reasons that no longer hold. */
export function acceptedProblems({ base, head, reasons }: AcceptedInput): AcceptedResult {
  const problems: Problem[] = [];
  const starts: { path: string; entries: number }[] = [];
  const read = reasons === undefined ? new Map<string, Reason>() : readReasons(reasons);
  if (read === undefined) problems.push(at(ACCEPTED_REASONS_FILE, "ACCEPTED_REASONS_INVALID", "the file is not `format: 1` with a valid list `accept` and nothing else"));
  const given = read ?? new Map<string, Reason>();
  const held = new Map<ListPath, ReadonlyMap<string, number>>();
  const unreadable = new Set<ListPath>();
  let lists = 0;

  for (const path of ACCEPTED_LISTS) {
    const text = head.get(path);
    const before = base.get(path);
    if (text === undefined) {
      if (before !== undefined) problems.push(at(path, "ACCEPTED_LIST_MISSING", "the base has this list and the head does not: empty it, never remove it"));
      continue;
    }
    lists += 1;
    const counts = readAcceptedList(path, text);
    if (counts === undefined) {
      unreadable.add(path);
      problems.push(at(path, "ACCEPTED_LIST_INVALID", "the list does not have the form of its tool"));
      continue;
    }
    held.set(path, counts);
    if (before === undefined) {
      starts.push({ path, entries: counts.size });
      continue;
    }
    const old = readAcceptedList(path, before);
    for (const [entry, count] of counts) {
      const from = old?.get(entry) ?? 0;
      if (count > from && given.get(reasonKey(path, entry))?.count !== count) {
        problems.push(at(path, "ACCEPTED_WITHOUT_REASON", `${entry}: the count grew from ${String(from)} to ${String(count)} without a reason for ${String(count)}`));
      }
    }
  }

  for (const { list, entry, count } of given.values()) {
    if (unreadable.has(list) || held.get(list)?.get(entry) === count) continue;
    problems.push(at(ACCEPTED_REASONS_FILE, "ACCEPTED_REASON_STALE", `${list} does not hold ${entry} with the count ${String(count)}`));
  }
  return { problems, starts, lists };
}
