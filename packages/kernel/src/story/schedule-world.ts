import { parse } from "yaml";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import { type Footprint, footprintKey } from "./footprint.ts";
import type { StepRecord } from "./steps.ts";

/** The human's backlog: the rank of the requests and what each waits for (ADR-0023). */
export interface Backlog {
  readonly order: readonly string[];
  readonly after: Readonly<Record<string, readonly string[]>>;
}

export interface BacklogResult {
  readonly backlog: Backlog;
  readonly problems: readonly Problem[];
}

const REQUEST_ID = /^REQ-\d{3,}$/;
const BACKLOG_KEYS = ["format", "order", "after"];

function byCodeUnit(a: string, b: string): number {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}

function isMap(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requestNumber(id: string): number {
  return Number(id.slice(4));
}

function stronglyConnected(nodes: readonly string[], edges: ReadonlyMap<string, readonly string[]>): string[][] {
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const groups: string[][] = [];
  let counter = 0;
  const visit = (node: string): void => {
    index.set(node, counter);
    low.set(node, counter);
    counter += 1;
    stack.push(node);
    onStack.add(node);
    for (const next of edges.get(node) ?? []) {
      if (!index.has(next)) {
        visit(next);
        low.set(node, Math.min(low.get(node) ?? 0, low.get(next) ?? 0));
      } else if (onStack.has(next)) {
        low.set(node, Math.min(low.get(node) ?? 0, index.get(next) ?? 0));
      }
    }
    if (low.get(node) !== index.get(node)) return;
    const group: string[] = [];
    for (;;) {
      const top = stack.pop();
      if (top === undefined) break;
      onStack.delete(top);
      group.push(top);
      if (top === node) break;
    }
    groups.push(group);
  };
  for (const node of nodes) if (!index.has(node)) visit(node);
  return groups;
}

/** Reads `.factory/backlog.yaml` (`undefined`: no file) and reports every problem, in a fixed order. Pure. */
export function parseBacklog(text: string | undefined, requests: readonly string[]): BacklogResult {
  const empty: Backlog = { order: [], after: {} };
  if (text === undefined) return { backlog: empty, problems: [] };
  const format = (message: string): Problem => problem("BACKLOG_FORMAT", message, 1);
  let data: unknown;
  try {
    data = parse(text);
  } catch {
    return { backlog: empty, problems: [format("the backlog is not YAML")] };
  }
  if (!isMap(data)) return { backlog: empty, problems: [format("the backlog must be a map")] };

  const formatProblems: Problem[] = [];
  const order: string[] = [];
  const after = new Map<string, string[]>();
  const badIds = new Set<string>();
  const checkId = (value: unknown, where: string): string | undefined => {
    if (typeof value === "string" && REQUEST_ID.test(value)) return value;
    const shown = typeof value === "string" ? value : JSON.stringify(value);
    if (!badIds.has(shown)) {
      badIds.add(shown);
      formatProblems.push(format(`${where}: \`${shown}\` is not a request ID`));
    }
    return undefined;
  };
  for (const [key, value] of Object.entries(data)) {
    if (!BACKLOG_KEYS.includes(key)) {
      formatProblems.push(format(`unknown key \`${key}\``));
    } else if (key === "format") {
      if (value !== 1) formatProblems.push(format("format must be 1"));
    } else if (key === "order") {
      if (!Array.isArray(value)) formatProblems.push(format("order must be a list of request IDs"));
      else for (const item of value) {
        const id = checkId(item, "order");
        if (id !== undefined) order.push(id);
      }
    } else if (!isMap(value)) {
      formatProblems.push(format("after must be a map from a request ID to a list of request IDs"));
    } else {
      for (const [request, waits] of Object.entries(value)) {
        const id = checkId(request, "after");
        if (!Array.isArray(waits)) {
          formatProblems.push(format(`after: \`${request}\` must wait for a list of request IDs`));
          continue;
        }
        const list: string[] = [];
        for (const item of waits) {
          const waited = checkId(item, "after");
          if (waited !== undefined) list.push(waited);
        }
        if (id !== undefined) after.set(id, [...(after.get(id) ?? []), ...list]);
      }
    }
  }
  if (!("format" in data)) formatProblems.splice(0, 0, format("format is missing"));

  const known = new Set(requests);
  const mentioned = new Set<string>([...order, ...after.keys(), ...[...after.values()].flat()]);
  const unknown = [...mentioned].filter((id) => !known.has(id)).sort(byCodeUnit);
  const unknownProblems = unknown.map((id) => problem("BACKLOG_UNKNOWN_REQUEST", `\`${id}\` is not a request`, 1));

  const seen = new Set<string>();
  const twice = new Set<string>();
  for (const id of order) {
    if (seen.has(id)) twice.add(id);
    seen.add(id);
  }
  const duplicateProblems = [...twice].sort(byCodeUnit).map((id) => problem("BACKLOG_DUPLICATE", `\`${id}\` is twice in order`, 1));

  const edges = new Map<string, string[]>();
  for (const [id, waits] of after) {
    if (known.has(id)) edges.set(id, waits.filter((wait) => known.has(wait)));
  }
  const cycles = stronglyConnected([...edges.keys()], edges)
    .filter((group) => group.length > 1 || (group[0] !== undefined && (edges.get(group[0]) ?? []).includes(group[0])))
    .map((group) => group.sort(byCodeUnit))
    .sort((a, b) => byCodeUnit(a[0] ?? "", b[0] ?? ""));
  const cycleProblems = cycles.map((group) => problem("BACKLOG_CYCLE", `requests wait for each other: ${group.join(", ")}`, 1));

  const problems = [...formatProblems, ...unknownProblems, ...duplicateProblems, ...cycleProblems];
  if (problems.length > 0) return { backlog: empty, problems };
  return { backlog: { order, after: Object.fromEntries(after) }, problems };
}

/** The requests in the human's rank, then the others by number. Pure. */
export function rankOrder(backlog: Backlog, requests: readonly string[]): string[] {
  const present = new Set(requests);
  const ranked = [...new Set(backlog.order)].filter((id) => present.has(id));
  const rest = requests.filter((id) => !ranked.includes(id)).sort((a, b) => requestNumber(a) - requestNumber(b) || byCodeUnit(a, b));
  return [...ranked, ...rest];
}

export interface RequestHold {
  readonly held: boolean;
  readonly blocked?: string;
}

const BLOCKING_REASONS = ["no-progress", "cap", "failed"];

/** Whether the human holds a request and whether its last run ended in a block. Pure. */
export function requestHold(steps: readonly StepRecord[], request: string): RequestHold {
  const own = steps.filter((record) => record.target === request);
  let held = false;
  let blocked: string | undefined;
  let lostStage: string | undefined;
  for (const record of own) {
    if (record.step === "schedule_held") held = true;
    else if (record.step === "schedule_resumed") {
      held = false;
      blocked = undefined;
      lostStage = undefined;
    } else if (record.step === "schedule_ended" && record.reason === "lost" && !record.codes?.includes("STAGE_PASSED")) {
      const stage = record.stage ?? "";
      blocked = lostStage === stage ? `${stage} lost` : undefined;
      lostStage = stage;
    } else if (record.step === "schedule_ended") {
      lostStage = undefined;
      blocked = record.reason !== undefined && BLOCKING_REASONS.includes(record.reason) ? `${record.stage ?? ""} ${record.reason}` : undefined;
    }
  }
  return blocked === undefined ? { held } : { held, blocked };
}

export interface DeliveredInput {
  readonly stories: number;
  readonly landed: number;
  readonly branch: "absent" | "ancestor" | "ahead";
}

/** Every story landed and the integration branch, if any, is in the main branch. Pure. */
export function isDelivered(input: DeliveredInput): boolean {
  return input.stories >= 1 && input.landed === input.stories && input.branch !== "ahead";
}

export function isInFlight(input: { readonly delivered: boolean; readonly started: number }): boolean {
  return !input.delivered && input.started > 0;
}

export type ScheduleClass = "delivered" | "planned" | "ignored";

export function scheduleClass(input: { readonly listed: boolean; readonly records: boolean; readonly delivered: boolean }): ScheduleClass {
  if (input.delivered) return "delivered";
  return input.listed || input.records ? "planned" : "ignored";
}

/** The changed files that collide with a footprint; an unknown footprint takes every file outside `.factory/`. Pure. */
export function baseMovedFiles(changed: readonly string[], footprint: Footprint): string[] {
  const moved = footprint.known
    ? changed.filter((file) => {
        const key = footprintKey(file);
        return key === undefined || footprint.files.some((known) => key === known || key.startsWith(`${known}/`));
      })
    : changed.filter((file) => !file.startsWith(".factory/"));
  return [...new Set(moved)].sort(byCodeUnit);
}

/** The changed files of `main` that a request has to take: those of its footprint and those under `.github/`. Pure (REQ-074/S-8). */
export function filesToTake(changed: readonly string[], footprint: Footprint): string[] {
  const workflows = changed.filter((file) => file.startsWith(".github/"));
  return [...new Set([...baseMovedFiles(changed, footprint), ...workflows])].sort(byCodeUnit);
}

/** The latest `until` that is later than `now`. Pure. */
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

export function latestPause(untils: readonly string[], now: string): string | undefined {
  const limit = Date.parse(now);
  let latest: string | undefined;
  let latestTime = limit;
  for (const until of untils) {
    const time = ISO_TIME.test(until) ? Date.parse(until) : Number.NaN;
    if (Number.isNaN(time) || time <= latestTime) continue;
    latest = until;
    latestTime = time;
  }
  return latest;
}

function typeName(value: unknown): string {
  if (value === null) return "null";
  return Array.isArray(value) ? "array" : typeof value;
}

/** The `predicted_files` of raw front matter; an entry that is not a text becomes a NUL text so the footprint fails closed. Pure. */
export function predictedOf(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.map((entry) => (typeof entry === "string" ? entry : `\u0000${typeName(entry)}`));
}
