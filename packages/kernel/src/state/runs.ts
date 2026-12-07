import { join } from "node:path";
import { nodeFs } from "../cli/node-fs.ts";
import { loadPriceTables, priceRun } from "../measure/pricing.ts";
import { buildRunRecord, nextRunId, normalizeRunRecord, type RunRecord, type RunRecordInput } from "../measure/record.ts";
import { readProjectLevel } from "../spec/project.ts";
import type { Problem } from "../spec/read.ts";
import { appendRecord, parseJsonLines } from "./records.ts";

export const RUNS_FILE = ".factory/state/runs.jsonl";

export interface RecordRunInput extends RunRecordInput {
  /** Directory holding `.factory/`. */
  readonly root: string;
  /** ISO time of the record; now by default. */
  readonly at?: string;
  /** Run ID chosen by the caller, for example to name the raw output file first; the next free one by default. */
  readonly runId?: string;
}

export async function readRunRecords(root: string): Promise<RunRecord[]> {
  return parseJsonLines<RunRecord>((await nodeFs.readText(join(root, RUNS_FILE))) ?? "").map(normalizeRunRecord);
}

/** Prices a run and appends its record to `runs.jsonl` (REQ-005/S-3). Nothing is appended when inputs are invalid. */
export async function recordRun(input: RecordRunInput): Promise<{ record?: RunRecord; problems: Problem[]; warnings: Problem[] }> {
  const { root } = input;
  const at = input.at ?? new Date().toISOString();
  const level = readProjectLevel((await nodeFs.readText(join(root, ".factory", "project.yaml"))) ?? "") ?? "unknown";
  const pricing = await loadPriceTables(root, nodeFs);
  const price = priceRun(input.output.models, at, pricing.tables);
  const runId = input.runId ?? nextRunId(at, (await readRunRecords(root)).at(-1)?.run_id);
  const built = buildRunRecord(input, { runId, at, level, cost: price.cost });
  const warnings = [...pricing.warnings, ...price.warnings];
  if (built.record === undefined) return { problems: built.problems, warnings };
  await appendRecord(join(root, RUNS_FILE), built.record);
  return { record: built.record, problems: [], warnings };
}
