import type { LotStatus, RequestStatus, StatusFacts } from "./status.ts";

/** A lot state with the request ids of its plan lot. */
export type LotView = LotStatus & { readonly requests: readonly string[] };

export interface MainRef {
  readonly ref: string;
  readonly sha: string;
}

export interface Ci {
  readonly state: "success" | "failure" | "pending" | "unknown";
  readonly pr?: string;
  readonly error?: string;
}

export type RequestView = RequestStatus & { readonly request: string; readonly sources: readonly string[]; readonly ci?: Ci };

const IN_FLIGHT_HEADER = "| Lot | Request | Session | Expected | Done | Remaining | Last activity (UTC) |";
const IN_FLIGHT_SEPARATOR = "|---|---|---|---|---|---|---|";

/** The lots-in-flight table of the orchestrator's handoff, or `no lot in flight`. Pure. */
export function formatInFlight(lots: readonly LotView[]): string {
  if (lots.length === 0) return "no lot in flight\n";
  const rows = lots.map((lot) => `| ${lot.lot} | ${lot.requests.join(", ")} | - | ${String(lot.expected)} | ${String(lot.done)} | ${lot.remaining.join(", ")} | ${lot.lastActivity ?? "-"} |`);
  return [IN_FLIGHT_HEADER, IN_FLIGHT_SEPARATOR, ...rows, ""].join("\n");
}

/** The main line, then one line per lot. Pure. */
export function formatLots(main: MainRef, lots: readonly LotView[]): string {
  const rows = lots.map((lot) => `${lot.lot} ${lot.state} ${String(lot.done)}/${String(lot.expected)} ${lot.reason} last ${lot.lastActivity ?? "-"}`);
  return [`main ${main.ref} ${main.sha}`, ...rows, ""].join("\n");
}

/** The names of the sources holding a step record of `request` or of its stories, in reading order. Pure. */
export function sourcesOf(facts: StatusFacts, request: string): string[] {
  const stories = facts.requests[request]?.stories ?? [];
  const targets = new Set([request, ...stories.map((story) => `${request}/${story}`)]);
  return facts.sources.filter((source) => source.steps.some((record) => targets.has(record.target))).map((source) => source.name);
}

/** The JSON document of `fx status --json`. Pure. */
export function statusJson(main: MainRef, lots: readonly LotView[], requests: readonly RequestView[]): string {
  return JSON.stringify({ main, lots, requests }) + "\n";
}

export type ParsedRecords = { readonly ok: true; readonly records: readonly unknown[] } | { readonly ok: false; readonly line: number };

/** The JSON objects of a JSON-lines text, or the number of the first line that is not one. Blank lines are skipped. Pure. */
export function parseRecords(text: string): ParsedRecords {
  const records: unknown[] = [];
  const lines = text.split("\n");
  for (const [index, text] of lines.entries()) {
    if (text.trim() === "") continue;
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch {
      return { ok: false, line: index + 1 };
    }
    if (typeof value !== "object" || value === null || Array.isArray(value)) return { ok: false, line: index + 1 };
    records.push(value);
  }
  return { ok: true, records };
}

/** The `wave` of the front matter of a request file; an empty text when there is none. Pure. */
export function waveOf(text: string): string {
  const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? "";
  const value = /^wave:\s*(.*?)\s*$/m.exec(front)?.[1] ?? "";
  return value.replace(/^["']|["']$/g, "");
}

const PASSED = new Set(["SUCCESS", "NEUTRAL", "SKIPPED"]);

function checkOutcome(check: unknown): "success" | "failure" | "pending" {
  const item = typeof check === "object" && check !== null ? (check as Record<string, unknown>) : {};
  const conclusion = item["conclusion"];
  if (typeof conclusion === "string" && conclusion !== "") return PASSED.has(conclusion) ? "success" : "failure";
  const state = item["state"];
  if (typeof state === "string" && state !== "") {
    if (state === "SUCCESS") return "success";
    return state === "PENDING" || state === "EXPECTED" ? "pending" : "failure";
  }
  return "pending";
}

/** The CI state from the output of `gh pr view --json state,statusCheckRollup`. Pure. */
export function ciOf(output: string): Ci {
  let data: unknown;
  try {
    data = JSON.parse(output);
  } catch {
    return { state: "unknown", error: "gh printed no JSON" };
  }
  const view = typeof data === "object" && data !== null ? (data as Record<string, unknown>) : {};
  const rollup = Array.isArray(view["statusCheckRollup"]) ? (view["statusCheckRollup"] as unknown[]) : [];
  const outcomes = rollup.map(checkOutcome);
  const state = outcomes.includes("failure") ? "failure" : outcomes.includes("pending") ? "pending" : "success";
  const pr = view["state"];
  return typeof pr === "string" ? { state, pr } : { state: "unknown", error: "gh printed no pull request state" };
}

/** The unknown CI state for a failed `gh`: the first line of its error. Pure. */
export function ciUnknown(error: string): Ci {
  return { state: "unknown", error: error.split("\n").find((text) => text.trim() !== "")?.trim() ?? "gh failed" };
}
