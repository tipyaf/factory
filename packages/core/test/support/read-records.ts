/** Run, gate and step records with free text in every field that no view gives, and a home whose copy holds them. */
import { appendFileSync } from "node:fs";
import { join } from "node:path";
import type { RunRecord } from "@factory/kernel/src/measure/record.ts";
import { commitToMain, core, dataFolder, type ImportedPair, makeCheckout, MARKER, rowsOf, statePath, writeList, writeState } from "./import-home.ts";

/** A record as the test wrote it; `at` and `target` are the ones of its row. */
export interface StateRecord {
  readonly at: string;
  readonly target: string;
}

export interface ProjectRecords {
  readonly steps?: readonly StateRecord[];
  readonly runs?: readonly StateRecord[];
  readonly gates?: readonly StateRecord[];
}

export function at(minute: number): string {
  return `2026-12-20T10:${String(minute).padStart(2, "0")}:00.000Z`;
}

/** The run of this minute; two runs of one minute need their own `run_id`. */
export function runRecord(target: string, minute: number, fields: Partial<RunRecord> = {}): RunRecord {
  const tokens = { input: 10 * minute, cache_write_5m: 200, cache_write_1h: 0, cache_read: 3000 + minute, output: 40 };
  return {
    run_id: `run-20261220T10${String(minute).padStart(2, "0")}00000Z-0000`,
    at: at(minute),
    level: "L1",
    target,
    step: "green",
    agent: "developer",
    attempt: 1,
    engine: "claude-code",
    engine_version: "2.1.307",
    models: { [MARKER]: tokens },
    requested_model: "claude-opus-5-6",
    effort: "medium",
    tokens,
    duration_ms: 1000 * minute,
    turns: 3,
    cost_reported: 0.25,
    cost_computed: 0.125 * minute,
    status: "success",
    raw_ref: `.factory/state/raw/${MARKER}.jsonl`,
    ...fields,
  };
}

export function stepRecord(target: string, minute: number, step: string, fields: Readonly<Record<string, unknown>> = {}): StateRecord {
  return { at: at(minute), target, ...{ level: "L1", step, reason: `${MARKER} a reason`, ...fields } };
}

export function gateRecord(target: string, minute: number, fields: Readonly<Record<string, unknown>> = {}): StateRecord {
  const passed = { level: "L1", stage: "build", result: "pass", problems: [], fingerprints: { [MARKER]: MARKER }, overridden: false };
  return { at: at(minute), target, ...passed, ...fields };
}

/** The line of a record in its state file, with one key that no reader knows. */
export function lineOf(record: StateRecord): string {
  return JSON.stringify({ ...record, unknown_key: `${MARKER} a note` });
}

const KINDS = ["steps", "runs", "gates"] as const;

/** Imports the checkouts of `alpha` and `beta`; the runs of `uncommitted` are in the working folder of `alpha` only. */
export async function importRecords(
  home: string,
  { alpha, beta, uncommitted = [] }: { readonly alpha: ProjectRecords; readonly beta: ProjectRecords; readonly uncommitted?: readonly StateRecord[] },
): Promise<ImportedPair> {
  const [one, two] = [makeCheckout(home, "one", "alpha"), makeCheckout(home, "two", "beta")];
  for (const [checkout, records] of [[one, alpha], [two, beta]] as const) {
    for (const kind of KINDS) {
      const lines = (records[kind] ?? []).map(lineOf);
      if (lines.length > 0) writeState(checkout, kind, lines);
    }
    commitToMain(checkout);
  }
  addRuns(one, uncommitted);
  await runCore(home, "migrate");
  writeList(dataFolder(home), [one, two]);
  await runCore(home, "import");
  return { home, one, two };
}

/** Adds runs to the working folder of a checkout, without a commit. */
export function addRuns(checkout: string, runs: readonly StateRecord[]): void {
  if (runs.length > 0) appendFileSync(join(checkout, statePath("runs")), runs.map((run) => `${lineOf(run)}\n`).join(""));
}

export async function runCore(home: string, command: string): Promise<void> {
  const run = await core(home, [command]);
  if (run.status !== 0) throw new Error(`core ${command} failed: ${run.stdout}${run.stderr}`);
}

/** Gives the id that the copy gave to a record. */
export function recordIds(home: string): (record: StateRecord) => number {
  const ids = new Map(rowsOf(home, "SELECT id, line FROM records").map((row) => [String(row["line"]), Number(row["id"])]));
  return (record) => {
    const id = ids.get(lineOf(record));
    if (id === undefined) throw new Error(`the copy does not hold ${lineOf(record)}`);
    return id;
  };
}
