import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Counts the refused reds and the specs verify runs of the factory's own records, before and from a split instant.
 *
 * Usage: node scripts/efficiency-report.ts [--root <folder>] [--split <ISO instant>] [--json]
 * Reads <root>/.factory/state/steps.jsonl, runs.jsonl and gates.jsonl and writes nothing. Exits 0, or 2 on wrong usage
 * or a state file that is there and cannot be read.
 */

export const DEFAULT_SPLIT = "2026-12-18T13:01:00Z";

export const USAGE = "usage: node scripts/efficiency-report.ts [--root <folder>] [--split <ISO instant>] [--json]";

export type Row = Readonly<Record<string, unknown>>;

export interface Records {
  readonly steps: readonly Row[];
  readonly runs: readonly Row[];
  readonly gates: readonly Row[];
}

/** A count and its ratio per 10 stories (`null` when the denominator is 0). */
export interface Ratio {
  readonly n: number;
  readonly per10: number | null;
}

export interface Block {
  readonly "red stories": number;
  readonly "precheck refusals": Ratio;
  readonly "red-gate refusals": Ratio;
  readonly "red attempt-2 runs": Ratio;
  readonly "specs stories gated": number;
  readonly "specs verify runs": Ratio;
  readonly "specs verdict reuses": Ratio;
}

/** The first instant of each record kind a ratio is computed from (`null` when there is none). */
export interface Since {
  readonly "red steps": string | null;
  readonly "precheck refusals": string | null;
  readonly "specs gates": string | null;
  readonly "specs verify steps": string | null;
}

export interface Report {
  readonly split: string;
  readonly since: Since;
  readonly before: Block;
  readonly from: Block;
}

export interface Options {
  readonly root: string;
  readonly split: string;
  readonly json: boolean;
}

const ISO_INSTANT = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

/** The instant of an ISO string in milliseconds, or `undefined` when it is not an ISO instant. */
export function parseInstant(text: unknown): number | undefined {
  if (typeof text !== "string") return undefined;
  const match = ISO_INSTANT.exec(text);
  if (match === null) return undefined;
  const [year, month, day, hour, minute, second] = match.slice(1, 7).map(Number) as [number, number, number, number, number, number];
  const calendar = new Date(Date.UTC(year, month - 1, day));
  calendar.setUTCFullYear(year);
  const sameDay = calendar.getUTCMonth() === month - 1 && calendar.getUTCDate() === day;
  if (!sameDay || hour > 23 || minute > 59 || second > 59) return undefined;
  const ms = Date.parse(text);
  return Number.isNaN(ms) ? undefined : ms;
}

/** The options of the command line, or `undefined` when they are wrong. */
export function parseArgs(args: readonly string[]): Options | undefined {
  let root = ".";
  let split = DEFAULT_SPLIT;
  let json = false;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === "--json") json = true;
    else if (arg === "--root" || arg === "--split") {
      const value = args[i + 1];
      if (value === undefined) return undefined;
      i += 1;
      if (arg === "--root") root = value;
      else split = value;
    } else return undefined;
  }
  if (parseInstant(split) === undefined) return undefined;
  return { root, split, json };
}

/** The records of a JSONL text, split on `\n` only, and the count of lines that are not a JSON object. */
export function parseJsonl(text: string): { readonly rows: readonly Row[]; readonly skipped: number } {
  const rows: Row[] = [];
  let skipped = 0;
  for (const line of text.split("\n")) {
    if (line === "") continue;
    try {
      const value: unknown = JSON.parse(line);
      if (typeof value === "object" && value !== null && !Array.isArray(value)) rows.push(value as Row);
      else skipped += 1;
    } catch {
      skipped += 1;
    }
  }
  return { rows, skipped };
}

function ratio(n: number, stories: number): Ratio {
  return { n, per10: stories === 0 ? null : Number(((n * 10) / stories).toFixed(1)) };
}

function targetOf(row: Row): string {
  return typeof row["target"] === "string" ? row["target"] : "";
}

function isStory(row: Row): boolean {
  return targetOf(row).includes("/");
}

function measureBlock(records: Records): Block {
  const redStories = new Set(records.steps.filter((row) => row["step"] === "red").map(targetOf)).size;
  const refused = records.steps.filter((row) => row["step"] === "red_refused");
  const precheck = refused.filter((row) => row["precheck"] === true).length;
  const attempt2 = records.runs.filter((row) => row["step"] === "red" && typeof row["attempt"] === "number" && row["attempt"] >= 2).length;
  const specsGates = records.gates.filter((row) => row["stage"] === "specs" && isStory(row));
  const gated = new Set(specsGates.map(targetOf)).size;
  const verifyRuns = records.steps.filter((row) => row["step"] === "verify" && row["stage"] === "specs" && isStory(row)).length;
  const reuses = specsGates.filter((row) => {
    const verifier = row["verifier"];
    return typeof verifier === "object" && verifier !== null && "reused_from" in verifier && (verifier as Row)["reused_from"] !== undefined;
  }).length;
  return {
    "red stories": redStories,
    "precheck refusals": ratio(precheck, redStories),
    "red-gate refusals": ratio(refused.length - precheck, redStories),
    "red attempt-2 runs": ratio(attempt2, redStories),
    "specs stories gated": gated,
    "specs verify runs": ratio(verifyRuns, gated),
    "specs verdict reuses": ratio(reuses, gated),
  };
}

function firstAt(rows: readonly Row[]): string | null {
  let first: { readonly ms: number; readonly at: string } | undefined;
  for (const row of rows) {
    const ms = parseInstant(row["at"]);
    if (ms !== undefined && (first === undefined || ms < first.ms)) first = { ms, at: row["at"] as string };
  }
  return first?.at ?? null;
}

function sinceOf(records: Records): Since {
  return {
    "red steps": firstAt(records.steps.filter((row) => row["step"] === "red")),
    "precheck refusals": firstAt(records.steps.filter((row) => row["step"] === "red_refused" && row["precheck"] === true)),
    "specs gates": firstAt(records.gates.filter((row) => row["stage"] === "specs" && isStory(row))),
    "specs verify steps": firstAt(records.steps.filter((row) => row["step"] === "verify" && row["stage"] === "specs" && isStory(row))),
  };
}

/** The report of the records, the ones with `at` earlier than the split in `before` and the others in `from`. */
export function measure(records: Records, split: string): Report {
  const splitMs = parseInstant(split) ?? Number.NaN;
  const isBefore = (row: Row): boolean => (parseInstant(row["at"]) ?? Number.POSITIVE_INFINITY) < splitMs;
  const part = (rows: readonly Row[], before: boolean): readonly Row[] => rows.filter((row) => isBefore(row) === before);
  const side = (before: boolean): Block =>
    measureBlock({ steps: part(records.steps, before), runs: part(records.runs, before), gates: part(records.gates, before) });
  return { split, since: sinceOf(records), before: side(true), from: side(false) };
}

function blockLines(block: Block): string[] {
  const count = (label: "red stories" | "specs stories gated"): string => `${label}: ${String(block[label])}`;
  const line = (label: Exclude<keyof Block, "red stories" | "specs stories gated">): string => {
    const { n, per10 } = block[label];
    return `${label}: ${String(n)} (${per10 === null ? "n/a" : per10.toFixed(1)} per 10 stories)`;
  };
  return [
    count("red stories"),
    line("precheck refusals"),
    line("red-gate refusals"),
    line("red attempt-2 runs"),
    count("specs stories gated"),
    line("specs verify runs"),
    line("specs verdict reuses"),
  ];
}

/** The text of the report, one block after the other. */
export function formatReport(report: Report): string {
  const since = Object.entries(report.since).map(([kind, at]) => `${kind} ${at === null ? "none" : String(at)}`);
  const window = [`first records: ${since.join(", ")}`, "a 'before' ratio mixes these windows when they differ"];
  return [...window, `before ${report.split}`, ...blockLines(report.before), `from ${report.split}`, ...blockLines(report.from)].join("\n");
}

/** The report as the object `--json` prints. */
export function reportJson(report: Report, skipped: number): unknown {
  return { ...report, skipped };
}

function readRows(root: string, name: string): { readonly rows: readonly Row[]; readonly skipped: number } {
  const path = join(root, ".factory", "state", name);
  try {
    return parseJsonl(readFileSync(path, "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { rows: [], skipped: 0 };
    console.error(`cannot read ${path}`);
    process.exit(2);
  }
}

if (import.meta.main) {
  const options = parseArgs(process.argv.slice(2));
  if (options === undefined) {
    console.error(USAGE);
    process.exit(2);
  }
  const steps = readRows(options.root, "steps.jsonl");
  const runs = readRows(options.root, "runs.jsonl");
  const gates = readRows(options.root, "gates.jsonl");
  const skipped = steps.skipped + runs.skipped + gates.skipped;
  const report = measure({ steps: steps.rows, runs: runs.rows, gates: gates.rows }, options.split);
  console.log(options.json ? JSON.stringify(reportJson(report, skipped)) : `${formatReport(report)}\nskipped lines: ${String(skipped)}`);
}
