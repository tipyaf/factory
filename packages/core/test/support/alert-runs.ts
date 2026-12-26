/** Series of runs of one group, and the causes that `alertsOf` and `core alerts` give for them. */
import type { RunRecord } from "@factory/kernel/src/measure/record.ts";
import type { Problem } from "@factory/kernel/src/spec/read.ts";
import type { Run } from "./import-home.ts";
import { at, runRecord } from "./read-records.ts";

export interface AlertMeasure {
  readonly metric: string;
  readonly count: number;
  readonly run: string;
  readonly model: string | null;
  readonly value: number;
  readonly median: number;
  readonly threshold: number;
  readonly mixed_models: boolean;
}

/** A cause of any kind; each kind has its own fields. */
export interface AlertCause {
  readonly cause: string;
  readonly level: string;
  readonly state: string;
  readonly step?: string;
  readonly first?: string;
  readonly last?: string;
  readonly run?: string;
  readonly cleared_by?: unknown;
  readonly measures?: readonly AlertMeasure[];
  readonly finding?: string;
  readonly proposals?: readonly { readonly code: string; readonly effect: string }[];
}

export interface AlertsDocument {
  readonly causes: readonly AlertCause[];
  readonly not_compared: number;
  readonly problems: readonly Problem[];
}

export function times<T>(count: number, value: T): T[] {
  return Array.from({ length: count }, () => value);
}

/** One run per cost, a minute apart from the minute `from`, alike in every other measure. `serial` keeps the ids of two series apart. */
export function series(
  costs: readonly (number | null)[],
  { from = 1, serial = 0, target = "REQ-010/S-1", ...fields }: Partial<RunRecord> & { readonly from?: number; readonly serial?: number } = {},
): RunRecord[] {
  return costs.map((cost_computed, index) => {
    const minute = from + index;
    const run_id = `run-${at(minute).replace(/[-:.]/g, "")}-${String(serial).padStart(4, "0")}`;
    return runRecord(target, minute, { run_id, duration_ms: 100, cost_computed, ...fields });
  });
}

/** The ids that a cause was cleared by, be they one id, a list or none. */
export function clearedBy(cause: AlertCause | undefined): string[] {
  return [cause?.cleared_by].flat().filter((id) => id !== null && id !== undefined).map(String);
}

export function alertsDocumentOf(run: Run): AlertsDocument {
  try {
    return JSON.parse(run.stdout) as AlertsDocument;
  } catch {
    throw new Error(`stdout is not one JSON document: ${run.stdout}\n${run.stderr}`);
  }
}
