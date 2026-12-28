/** Records as the ledger reads them, one line each, and the entries that `ledgerOf` and `core errors` give for them. */
import { createHash } from "node:crypto";
import type { Problem } from "@factory/kernel/src/spec/read.ts";
import { MARKER, type Run } from "./import-home.ts";
import { at, lineOf, type StateRecord } from "./read-records.ts";

export const COMMIT = "abcdef1234567";

export interface LedgerEvidence {
  readonly kind: string;
  readonly at: string | null;
  readonly record: string | null;
  readonly run: string | null;
  readonly commit: string | null;
  /** Of a closed alert only: the ids of what cleared it. */
  readonly runs?: readonly (string | number)[];
}

export interface LedgerEntry {
  readonly id: string;
  readonly project: string | null;
  readonly target: string | null;
  readonly source: string;
  readonly code: string;
  readonly at: string;
  readonly owner: { readonly agent: string; readonly model: string; readonly run: string | null };
  readonly state: string;
  readonly evidence: LedgerEvidence | null;
}

export interface ErrorsDocument {
  readonly entries: readonly LedgerEntry[];
  readonly advisory: number;
  readonly problems: readonly Problem[];
}

/** The records of one project, by the state file that holds them. */
export interface LedgerRecords {
  readonly runs?: readonly StateRecord[];
  readonly gates?: readonly StateRecord[];
  readonly overrides?: readonly StateRecord[];
  readonly corrections?: readonly StateRecord[];
  readonly steps?: readonly StateRecord[];
}

/** The input of `ledgerOf` that comes from the copy: the text of each line with its project. */
export function ledgerRows(projects: Readonly<Record<string, LedgerRecords>>) {
  const rows = (kind: keyof LedgerRecords) =>
    Object.entries(projects).flatMap(([project, records]) => (records[kind] ?? []).map((record) => ({ project, text: lineOf(record) })));
  return { runs: rows("runs"), gates: rows("gates"), overrides: rows("overrides"), corrections: rows("corrections"), steps: rows("steps") };
}

/** The first 12 characters of the sha256 of the line of a record. */
export function shortHash(record: StateRecord): string {
  return createHash("sha256").update(lineOf(record)).digest("hex").slice(0, 12);
}

/** The id of the entry of a record, or of its n-th finding. */
export function entryId(record: StateRecord, finding?: number): string {
  return `E-${shortHash(record)}${finding === undefined ? "" : `-${String(finding)}`}`;
}

export function overrideRecord(target: string, minute: number, fields: Readonly<Record<string, unknown>> = {}): StateRecord {
  const override = { level: "L1", stage: "build", by: MARKER, reason: `${MARKER} a reason`, previous_result: "fail" };
  return { at: at(minute), target, ...override, ...fields };
}

export function correctionRecord(target: string, minute: number, fields: Readonly<Record<string, unknown>> = {}): StateRecord {
  return { at: at(minute), target, ...{ level: "L1", by: MARKER, reason: `${MARKER} a reason`, cause: "code", ...fields } };
}

/** A problem of a gate or a defect, with free text. */
export function recordedProblem(code: string) {
  return { path: `${MARKER}.ts`, line: 1, code, message: `${MARKER} a message` };
}

/** A finding of a review step, with free text. */
export function finding(className: "fix" | "advisory" | "unproven") {
  return { title: `${MARKER} a title`, severity: "low", rule: "CODE-002", proof: { command: `${MARKER} a command`, output: `${MARKER} an output` }, class: className };
}

export function errorsOf(run: Run): ErrorsDocument {
  try {
    return JSON.parse(run.stdout) as ErrorsDocument;
  } catch {
    throw new Error(`stdout is not one JSON document: ${run.stdout}\n${run.stderr}`);
  }
}
