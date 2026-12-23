import { isMap, isSeq, LineCounter, parseDocument } from "yaml";
import type { Node } from "yaml";
import type { Problem } from "./read.ts";

export interface PlanEstimate {
  readonly buildUsd: number;
  readonly gatesUsd: number;
}

export interface PlanLimit {
  /** Last day, `YYYY-MM-DD`, as written. */
  readonly by: string;
  readonly buildUsd: number;
}

export interface PlanLot {
  readonly id: string;
  readonly wave: string;
  readonly lane: "lot" | "hotfix";
  readonly table: string;
  readonly requests: readonly string[];
  readonly dependsOn: readonly string[];
  readonly estimate?: PlanEstimate;
  readonly limit?: PlanLimit;
  readonly summary: string;
}

export interface Plan {
  readonly lots: readonly PlanLot[];
}

export interface PlanResult {
  readonly plan?: Plan;
  readonly problems: readonly Problem[];
}

const LOT_KEYS = new Set(["id", "wave", "lane", "table", "requests", "depends_on", "estimate", "limit", "summary"]);
const LOT_ID = /^\d+\.\d+[a-z]?$/;
const HOTFIX_ID = /^hotfix-(REQ-\d{3,})$/;
const REQUEST_ID = /^REQ-\d{3,}$/;
const WAVE = /^W[0-6]$/;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

interface Raw {
  readonly id?: unknown;
  readonly wave?: unknown;
  readonly lane?: unknown;
  readonly table?: unknown;
  readonly requests?: unknown;
  readonly depends_on?: unknown;
  readonly estimate?: unknown;
  readonly limit?: unknown;
  readonly summary?: unknown;
}

interface RawAmounts {
  readonly by?: unknown;
  readonly build_usd?: unknown;
  readonly gates_usd?: unknown;
}

function isRecord(value: unknown): value is Raw & RawAmounts {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isAmount(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function isStringList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function isRealDate(text: string): boolean {
  const match = DATE.exec(text);
  if (match === null) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/** What is wrong with the lot's fields, one message each. */
function lotFaults(raw: Raw): string[] {
  const faults: string[] = [];
  for (const key of Object.keys(raw)) {
    if (!LOT_KEYS.has(key)) faults.push(`unknown key \`${key}\``);
  }
  const { id, wave, lane, table, requests, depends_on: dependsOn, estimate, limit, summary } = raw;
  const hotfix = lane === "hotfix";
  if (lane !== undefined && lane !== "lot" && lane !== "hotfix") faults.push("`lane` must be `lot` or `hotfix`");
  if (typeof id !== "string") faults.push("`id` is missing or not a string");
  else if (hotfix ? !HOTFIX_ID.test(id) : !LOT_ID.test(id)) {
    faults.push(`\`id\` ${id} does not fit the ${hotfix ? "hotfix-REQ-nnn" : "lot"} pattern`);
  }
  if (typeof wave !== "string" || !WAVE.test(wave)) faults.push("`wave` is missing or not W0 to W6");
  if (table !== undefined && (typeof table !== "string" || table === "")) faults.push("`table` must be a string");
  if (typeof summary !== "string" || summary === "") faults.push("`summary` is missing or not a string");
  if (requests !== undefined && !(isStringList(requests) && requests.every((item) => REQUEST_ID.test(item)))) {
    faults.push("`requests` must be a list of REQ-nnn");
  }
  if (dependsOn !== undefined && !isStringList(dependsOn)) faults.push("`depends_on` must be a list of lot ids");
  if (hotfix && typeof id === "string") {
    const own = HOTFIX_ID.exec(id)?.[1];
    const held = isStringList(requests) ? requests : [];
    if (own !== undefined && (held.length !== 1 || held[0] !== own)) {
      faults.push(`a hotfix lot holds exactly its own request ${own}`);
    }
  }
  if (estimate !== undefined) {
    if (!isRecord(estimate) || !isAmount(estimate.build_usd) || !isAmount(estimate.gates_usd)) {
      faults.push("`estimate` needs `build_usd` and `gates_usd`, numbers of 0 or more");
    } else if (Object.keys(estimate).some((key) => key !== "build_usd" && key !== "gates_usd")) {
      faults.push("`estimate` has an unknown key");
    }
  }
  if (limit !== undefined) {
    if (!isRecord(limit) || !isAmount(limit.build_usd) || typeof limit.by !== "string") {
      faults.push("`limit` needs `by` (YYYY-MM-DD) and `build_usd`, a number of 0 or more");
    } else if (!isRealDate(limit.by)) {
      faults.push(`\`limit.by\` ${limit.by} is not a calendar date`);
    } else if (Object.keys(limit).some((key) => key !== "by" && key !== "build_usd")) {
      faults.push("`limit` has an unknown key");
    }
  }
  return faults;
}

function toLot(raw: Raw): PlanLot {
  const lane = raw.lane === "hotfix" ? "hotfix" : "lot";
  const estimate = raw.estimate as { build_usd: number; gates_usd: number } | undefined;
  const limit = raw.limit as { by: string; build_usd: number } | undefined;
  const wave = raw.wave as string;
  return {
    id: raw.id as string,
    wave,
    lane,
    table: (raw.table as string | undefined) ?? wave,
    requests: (raw.requests as string[] | undefined) ?? [],
    dependsOn: (raw.depends_on as string[] | undefined) ?? [],
    ...(estimate === undefined
      ? {}
      : { estimate: { buildUsd: estimate.build_usd, gatesUsd: estimate.gates_usd } }),
    ...(limit === undefined ? {} : { limit: { by: limit.by, buildUsd: limit.build_usd } }),
    summary: raw.summary as string,
  };
}

/** The lots of the first dependency loop found, in loop order, or undefined. */
function findCycle(lots: readonly PlanLot[]): string[] | undefined {
  const dependencies = new Map(lots.map((lot) => [lot.id, lot.dependsOn]));
  const done = new Set<string>();
  const visit = (id: string, path: string[]): string[] | undefined => {
    const at = path.indexOf(id);
    if (at >= 0) return path.slice(at);
    if (done.has(id)) return undefined;
    for (const next of dependencies.get(id) ?? []) {
      if (!dependencies.has(next)) continue;
      const found = visit(next, [...path, id]);
      if (found !== undefined) return found;
    }
    done.add(id);
    return undefined;
  };
  for (const lot of lots) {
    const found = visit(lot.id, []);
    if (found !== undefined) return found;
  }
  return undefined;
}

function nodeLine(node: unknown, lineCounter: LineCounter): number {
  const range = (node as Node | null | undefined)?.range;
  return range === undefined || range === null ? 1 : lineCounter.linePos(range[0]).line;
}

/** Reads the text of `.factory/plan.yaml`. Pure: no file system access. */
export function parsePlan(text: string): PlanResult {
  const lineCounter = new LineCounter();
  const document = parseDocument(text, { lineCounter });
  const format = (message: string, line = 1): PlanResult => ({
    problems: [{ code: "PLAN_FORMAT", message, line }],
  });
  const firstError = document.errors[0];
  if (firstError !== undefined) {
    return format(firstError.message.split("\n")[0] ?? firstError.code, firstError.linePos?.[0].line ?? 1);
  }
  const root = document.contents;
  if (!isMap(root)) return format("the plan must be a mapping of `format` and `lots`");
  const problems: Problem[] = [];
  const flag = (code: string, message: string, line: number): void => {
    problems.push({ code, message, line });
  };
  let lotsNode: unknown;
  let hasFormat = false;
  for (const pair of root.items) {
    const key = String((pair.key as { value?: unknown } | null)?.value);
    const line = nodeLine(pair.key, lineCounter);
    if (key === "format") {
      hasFormat = true;
      if ((pair.value as { value?: unknown } | null)?.value !== 1) flag("PLAN_FORMAT", "`format` must be 1", line);
    } else if (key === "lots") lotsNode = pair.value;
    else flag("PLAN_FORMAT", `unknown top-level key \`${key}\``, line);
  }
  if (!hasFormat) flag("PLAN_FORMAT", "`format` is missing", 1);
  if (!isSeq(lotsNode)) {
    flag("PLAN_FORMAT", "`lots` must be a list", 1);
    return { problems };
  }
  if (problems.length > 0) return { problems };

  const lots: PlanLot[] = [];
  const lines = new Map<string, number>();
  const invalidIds = new Set<string>();
  let js: unknown;
  try {
    js = document.toJS();
  } catch (error) {
    // An unresolved or expanding alias is not in `document.errors`; only the conversion finds it.
    return format(error instanceof Error ? error.message : String(error));
  }
  const rawLots: unknown[] = isRecord(js) && Array.isArray((js as { lots?: unknown }).lots) ? (js as { lots: unknown[] }).lots : [];
  for (const [index, item] of lotsNode.items.entries()) {
    const line = nodeLine(item, lineCounter);
    const raw: unknown = rawLots[index];
    if (!isRecord(raw)) {
      flag("PLAN_FIELD_INVALID", "a lot must be a mapping", line);
      continue;
    }
    const faults = lotFaults(raw);
    for (const fault of faults) flag("PLAN_FIELD_INVALID", fault, line);
    if (faults.length > 0) {
      if (typeof raw.id === "string") invalidIds.add(raw.id);
      continue;
    }
    const lot = toLot(raw);
    if (lines.has(lot.id)) {
      flag("PLAN_DUPLICATE_LOT", `lot ${lot.id} is also at line ${String(lines.get(lot.id))}`, line);
      continue;
    }
    lines.set(lot.id, line);
    lots.push(lot);
  }

  const holders = new Map<string, string>();
  for (const lot of lots) {
    for (const request of lot.requests) {
      const holder = holders.get(request);
      if (holder !== undefined && holder !== lot.id) {
        flag("PLAN_REQUEST_TWICE", `${request} is in lots ${holder} and ${lot.id}`, lines.get(lot.id) ?? 1);
      } else holders.set(request, lot.id);
    }
    for (const dependency of lot.dependsOn) {
      if (!lines.has(dependency) && !invalidIds.has(dependency)) {
        flag("PLAN_UNKNOWN_DEPENDENCY", `lot ${lot.id} depends on ${dependency}, which no lot has`, lines.get(lot.id) ?? 1);
      }
    }
  }
  const cycle = findCycle(lots);
  if (cycle !== undefined) {
    flag("PLAN_CYCLE", `the dependencies loop: ${[...cycle, cycle[0]].join(" -> ")}`, lines.get(cycle[0] ?? "") ?? 1);
  }
  return problems.length > 0 ? { problems } : { plan: { lots }, problems };
}
