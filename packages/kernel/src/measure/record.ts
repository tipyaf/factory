import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import type { RateWindow, RunOutput, RunReason, RunStatus, Tokens } from "./claude-code-output.ts";
import { sampleSeries, type ContextMeasure } from "./context.ts";

export const RAW_DIR = ".factory/state/raw/";

export const RAW_RETENTION_DAYS = 30;

/** What the caller knows about a run; the rest comes from the project and the clock. */
export interface RunRecordInput {
  readonly target: string;
  readonly step: string;
  readonly agent: string;
  readonly attempt: number;
  /** Path of the raw output file, relative to the project root, under `.factory/state/raw/`. */
  readonly rawRef: string;
  readonly output: RunOutput;
  /** Model the run asked for; `null` when the engine default was used. */
  readonly requestedModel?: string | null;
  /** Effort the run asked for; `null` when the engine default was used. */
  readonly effort?: string | null;
  /** True when the engine ended the run for its context (REQ-035/S-4). */
  readonly stopped?: boolean;
}

export interface RunRecordContext {
  readonly runId: string;
  readonly at: string;
  readonly level: string;
  readonly cost: number | null;
}

/** One line of `runs.jsonl`. */
export interface RunRecord {
  readonly run_id: string;
  readonly at: string;
  readonly level: string;
  readonly target: string;
  readonly step: string;
  readonly agent: string;
  readonly attempt: number;
  readonly engine: "claude-code";
  readonly engine_version: string | null;
  readonly models: Readonly<Record<string, Tokens>>;
  /** Absent from records written before REQ-006/S-4; read as `null`. */
  readonly requested_model?: string | null;
  readonly effort?: string | null;
  readonly tokens: Tokens;
  readonly duration_ms: number | null;
  readonly turns: number | null;
  readonly cost_reported: number | null;
  readonly cost_computed: number | null;
  readonly status: RunStatus;
  readonly raw_ref: string;
  /** Absent from records written before REQ-035/S-1, and from runs with no main-chain turn. */
  readonly context?: RunContext;
  /** Present on a failed run; absent from records written before REQ-025/S-2. */
  readonly reason?: RunReason;
  /** Absent from records written before REQ-072/S-2, and from runs that named no limit. */
  readonly rate_limit?: readonly RateWindow[];
}

export interface RunContext {
  readonly window: number | null;
  readonly turns: number;
  readonly peak: number;
  readonly peak_turn: number | null;
  readonly drops: number;
  readonly compact_events: number;
  readonly series: readonly number[];
  readonly series_step: number;
  /** Present, and true, only on a run the engine ended for its context (REQ-035/S-4). */
  readonly stopped?: true;
}

const SERIES_LIMIT = 200;

const RUN_ID = /^run-(\d{8}T\d{9}Z)-(\d{4})$/;

/** A run ID after `last`: the time of `at`, then a counter that keeps IDs unique and sorted. */
export function nextRunId(at: string, last: string | undefined): string {
  const stamp = at.replace(/[-:.]/g, "");
  const previous = RUN_ID.exec(last ?? "");
  if (previous === null) return `run-${stamp}-0000`;
  const [, lastStamp = "", lastCount = "0"] = previous;
  if (stamp > lastStamp) return `run-${stamp}-0000`;
  return `run-${lastStamp}-${String(Number(lastCount) + 1).padStart(4, "0")}`;
}

/** The raw output files among `names` whose run started more than the retention before `at`. Pure. */
export function expiredRawFiles(names: readonly string[], at: string): string[] {
  const limit = Date.parse(at) - RAW_RETENTION_DAYS * 24 * 60 * 60 * 1000;
  return names.filter((name) => {
    if (!name.endsWith(".jsonl")) return false;
    const stamp = RUN_ID.exec(name.slice(0, -".jsonl".length))?.[1] ?? "";
    return Date.parse(stamp.replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)(\d{3})Z$/, "$1-$2-$3T$4:$5:$6.$7Z")) < limit;
  });
}

/** What a path is, its last link not followed. */
export type PathKind = "missing" | "folder" | "link" | "other";

/** Refuses a raw folder that could lead the outputs, or their pruning, elsewhere. Pure. */
export function rawDirProblems(state: PathKind, raw: PathKind): Problem[] {
  if (state !== "link" && (raw === "missing" || raw === "folder")) return [];
  return [problem("RAW_DIR_UNSAFE", `${RAW_DIR} must be a folder, and neither it nor .factory/state may be a link`, 1)];
}

function required(value: string, key: string): Problem[] {
  return value.trim() === "" ? [problem("RUN_RECORD_INVALID", `\`${key}\` is required`, 1)] : [];
}

function runContext(measure: ContextMeasure, stopped: boolean): RunContext {
  const sampled = sampleSeries(measure.series, SERIES_LIMIT);
  return {
    window: measure.window,
    turns: measure.turns,
    peak: measure.peak,
    peak_turn: measure.peakTurn,
    drops: measure.drops,
    compact_events: measure.compactEvents,
    series: sampled.series,
    series_step: sampled.step,
    ...(stopped ? { stopped: true as const } : {}),
  };
}

/** Checks the inputs and builds the record. Pure. */
export function buildRunRecord(input: RunRecordInput, context: RunRecordContext): { record?: RunRecord; problems: Problem[] } {
  const problems = [...required(input.target, "target"), ...required(input.step, "step"), ...required(input.agent, "agent")];
  if (!Number.isInteger(input.attempt) || input.attempt < 1) {
    problems.push(problem("RUN_RECORD_INVALID", "`attempt` must be a whole number of 1 or more", 1));
  }
  if (!input.rawRef.startsWith(RAW_DIR) || input.rawRef.length === RAW_DIR.length) {
    problems.push(problem("RUN_RECORD_INVALID", `\`raw_ref\` must be a file under ${RAW_DIR}`, 1));
  }
  if (problems.length > 0) return { problems };
  const { output } = input;
  const record: RunRecord = {
    run_id: context.runId,
    at: context.at,
    level: context.level,
    target: input.target,
    step: input.step,
    agent: input.agent,
    attempt: input.attempt,
    engine: "claude-code",
    engine_version: output.engineVersion ?? null,
    models: output.models,
    requested_model: input.requestedModel ?? null,
    effort: input.effort ?? null,
    tokens: output.tokens,
    duration_ms: output.durationMs,
    turns: output.turns,
    cost_reported: output.costReported,
    cost_computed: context.cost,
    status: output.status,
    raw_ref: input.rawRef,
    ...(output.context.turns > 0 ? { context: runContext(output.context, input.stopped === true) } : {}),
    ...(output.reason === null ? {} : { reason: { code: output.reason.code, message: output.reason.message } }),
    ...(output.rateLimit === undefined ? {} : { rate_limit: output.rateLimit }),
  };
  return { record, problems };
}

/** A record as read from `runs.jsonl`: fields added after it was written read as `null` (REQ-006/S-4). Pure. */
export function normalizeRunRecord(record: RunRecord): RunRecord {
  return { ...record, requested_model: record.requested_model ?? null, effort: record.effort ?? null };
}
