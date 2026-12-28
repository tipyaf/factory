import type { RunRecord } from "@factory/kernel/src/measure/record.ts";
import { alertThreshold, median, SAMPLE_MAX, SAMPLE_MIN, type AlertLevel } from "@factory/kernel/src/measure/thresholds.ts";
import type { Problem } from "@factory/kernel/src/spec/read.ts";
import { runsByGroup, type Group, type ProjectRuns, type RequestFacts } from "./groups.ts";
import type { ModelRate } from "./model-errors.ts";
import type { ProjectLimits } from "./usage.ts";

const DIGEST_WINDOW = 10;
const DIGEST_OCCURRENCES = 3;
const CLEARING_RUNS = 3;
const DIGEST_HOURS = 24;
const SECRET_CODE = "RECORD_SECRET";

const EFFECTS = {
  "lower-effort": "fewer output tokens per turn, so a lower cost per run",
  "split-work": "a smaller story, so fewer turns and tokens per run",
  "faster-checks": "less time waiting for commands",
  "sharper-briefing": "fewer turns spent searching",
  "smaller-briefing": "less context at every turn",
} as const;

type Code = keyof typeof EFFECTS;

interface Measure {
  readonly name: string;
  readonly codes: readonly Code[];
  readonly of: (run: RunRecord) => number | null;
}

const MEASURES = {
  cost_computed: { name: "cost", codes: ["lower-effort", "split-work"], of: (run) => run.cost_computed },
  duration_ms: { name: "duration", codes: ["faster-checks", "split-work"], of: (run) => run.duration_ms },
  turns: { name: "number of turns", codes: ["sharper-briefing", "split-work"], of: (run) => run.turns },
  context_peak: { name: "context peak", codes: ["smaller-briefing", "split-work"], of: (run) => run.context?.peak ?? null },
} satisfies Readonly<Record<string, Measure>>;

export type Metric = keyof typeof MEASURES;

const METRICS = Object.keys(MEASURES) as readonly Metric[];

export interface CauseMeasure {
  readonly metric: Metric;
  readonly count: number;
  readonly run: string;
  readonly model: string | null;
  readonly value: number;
  readonly median: number;
  readonly threshold: number;
  /** The number of values the run was compared with. */
  readonly sample: number;
  readonly mixed_models: boolean;
}

type CauseState = "active" | "cleared";

export interface RunsCause extends Omit<Group, "comparable"> {
  readonly cause: "runs";
  readonly level: AlertLevel;
  readonly state: CauseState;
  readonly first: string;
  readonly last: string;
  readonly run: string;
  readonly cleared_by: readonly string[];
  readonly measures: readonly CauseMeasure[];
  readonly finding: string;
  readonly proposals: readonly { readonly code: Code; readonly effect: string }[];
}

export interface SecretCause {
  readonly cause: "secret-found";
  readonly level: "immediate";
  readonly state: CauseState;
  readonly first: string;
  readonly last: string;
  readonly count: number;
  readonly cleared_by: readonly number[];
}

export interface UsageCause {
  readonly cause: "usage-near";
  readonly level: "immediate";
  readonly state: "active";
  readonly project: string;
  readonly window: string;
  readonly utilization: number | null;
  readonly resets_at: string | null;
}

export interface ModelCause {
  readonly cause: "model-errors";
  readonly level: "immediate";
  readonly state: "active";
  readonly agent: string;
  readonly model: string;
  readonly runs: number;
  readonly errors: number;
  readonly rate: number | null;
  readonly replacement: string | null;
  readonly proposals: readonly { readonly code: "other-model"; readonly effect: string }[];
}

export type Cause = RunsCause | SecretCause | UsageCause | ModelCause;

export interface ImportRow {
  readonly id: number;
  readonly at: string;
  readonly result: string;
  readonly code: string | null;
}

/** The problem that the row of a failed import keeps: a secret before any other. */
export function recordedProblem(problems: readonly Problem[]): Problem | undefined {
  return problems.find(({ code }) => code === SECRET_CODE) ?? problems[0];
}

/** A value of a run, compared with the earlier runs; `thresholds` is null when they are too few. */
interface Point {
  readonly run: RunRecord;
  readonly value: number;
  readonly median: number;
  readonly thresholds: Readonly<Record<AlertLevel, number>> | null;
  readonly sample: number;
  readonly mixed: boolean;
}

function modelOf(run: RunRecord): string | null {
  return run.requested_model ?? null;
}

/** The points of the runs that have the measure, in their order. */
function pointsOf(runs: readonly RunRecord[], metric: Metric): Point[] {
  const earlier: { readonly model: string | null; readonly value: number }[] = [];
  const points: Point[] = [];
  for (const run of runs) {
    const value = MEASURES[metric].of(run);
    if (value === null) continue;
    const model = modelOf(run);
    const same = earlier.filter((item) => item.model === model);
    const sample = (same.length >= SAMPLE_MIN ? same : earlier).slice(-SAMPLE_MAX);
    const values = sample.map((item) => item.value);
    const immediate = alertThreshold(values, "immediate");
    const digest = alertThreshold(values, "digest");
    const thresholds = immediate === null || digest === null ? null : { immediate, digest };
    const mixed = sample.some((item) => item.model !== model);
    points.push({ run, value, median: median(values), thresholds, sample: values.length, mixed });
    if (run.status === "success") earlier.push({ model, value });
  }
  return points;
}

/** A measure that raised a cause of one level. */
interface Raised {
  readonly measure: CauseMeasure;
  readonly occurrences: readonly RunRecord[];
  /** The runs that cleared it; null while it is active. */
  readonly clearedBy: readonly RunRecord[] | null;
}

function raisedOf(points: readonly Point[], metric: Metric, level: AlertLevel): Raised | null {
  const seen = level === "digest" ? points.slice(-DIGEST_WINDOW) : points;
  const occurrences = seen.flatMap((point) => {
    const threshold = point.thresholds?.[level];
    return threshold !== undefined && point.value > threshold ? [{ point, threshold }] : [];
  });
  const found = occurrences.at(-1);
  if (found === undefined || (level === "digest" && occurrences.length < DIGEST_OCCURRENCES)) return null;
  const { point, threshold } = found;
  // No run after the last occurrence is over the threshold of the level, or it would be the last one.
  const after = points.slice(points.indexOf(point) + 1).filter(({ run }) => run.status === "success");
  const measure = {
    metric,
    count: occurrences.length,
    run: point.run.run_id,
    model: modelOf(point.run),
    value: point.value,
    median: point.median,
    threshold,
    sample: point.sample,
    mixed_models: point.mixed,
  };
  const clearedBy = after.length >= CLEARING_RUNS ? after.slice(0, CLEARING_RUNS).map(({ run }) => run) : null;
  return { measure, occurrences: occurrences.map((item) => item.point.run), clearedBy };
}

function byTime(a: RunRecord, b: RunRecord): number {
  return Date.parse(a.at) - Date.parse(b.at) || a.run_id.localeCompare(b.run_id);
}

function findingOf({ agent, step }: Group, level: AlertLevel, metrics: readonly Metric[]): string {
  const names = metrics.map((metric) => MEASURES[metric].name).join(", ");
  const how = level === "immediate" ? "went far above" : "is repeatedly above";
  return `The ${agent} at the step ${step} ${how} its usual level for: ${names}.`;
}

function proposalsOf(metrics: readonly Metric[]): RunsCause["proposals"] {
  const codes = new Set<Code>(metrics.flatMap((metric) => MEASURES[metric].codes));
  return [...codes].map((code) => ({ code, effect: EFFECTS[code] }));
}

function causeOf(group: Group, level: AlertLevel, raised: readonly Raised[]): RunsCause | null {
  const occurrences = raised.flatMap((item) => item.occurrences).sort(byTime);
  const first = occurrences[0];
  const last = occurrences.at(-1);
  if (first === undefined || last === undefined) return null;
  const clearers = [...new Set(raised.flatMap((item) => item.clearedBy ?? []))].sort(byTime);
  const metrics = raised.map(({ measure }) => measure.metric);
  const { project, type, step, agent, stack, size } = group;
  return {
    cause: "runs",
    level,
    state: raised.every((item) => item.clearedBy !== null) ? "cleared" : "active",
    project,
    type,
    step,
    agent,
    stack,
    size,
    first: first.at,
    last: last.at,
    run: last.run_id,
    cleared_by: clearers.map((run) => run.run_id),
    measures: raised.map(({ measure }) => measure),
    finding: findingOf(group, level, metrics),
    proposals: proposalsOf(metrics),
  };
}

function groupCauses(group: Group, runs: readonly RunRecord[]): RunsCause[] {
  const ordered = [...runs].sort(byTime);
  const points = METRICS.map((metric) => ({ metric, points: pointsOf(ordered, metric) }));
  const immediate = points.flatMap((item) => raisedOf(item.points, item.metric, "immediate") ?? []);
  const active = new Set(immediate.filter((item) => item.clearedBy === null).map(({ measure }) => measure.metric));
  const digest = points.filter((item) => !active.has(item.metric)).flatMap((item) => raisedOf(item.points, item.metric, "digest") ?? []);
  return [causeOf(group, "immediate", immediate), causeOf(group, "digest", digest)].filter((cause) => cause !== null);
}

function runsCauses(projects: readonly ProjectRuns[], facts: readonly RequestFacts[]): { causes: RunsCause[]; not_compared: number } {
  const groups = runsByGroup(projects, facts);
  const causes = groups.filter(({ group }) => group.comparable).flatMap(({ group, runs }) => groupCauses(group, runs));
  const not_compared = groups.filter(({ group }) => !group.comparable).reduce((count, { runs }) => count + runs.length, 0);
  return { causes, not_compared };
}

function secretCauses(imports: readonly ImportRow[]): SecretCause[] {
  const ordered = [...imports].sort((a, b) => a.id - b.id);
  const found = ordered.filter((row) => row.code === SECRET_CODE);
  const first = found[0];
  const last = found.at(-1);
  if (first === undefined || last === undefined) return [];
  const sound = ordered.find((row) => row.id > last.id && row.result === "done");
  const state = sound === undefined ? "active" : "cleared";
  const cleared_by = sound === undefined ? [] : [sound.id];
  return [{ cause: "secret-found", level: "immediate", state, first: first.at, last: last.at, count: found.length, cleared_by }];
}

function usageCauses(limits: readonly ProjectLimits[]): UsageCause[] {
  return limits.flatMap(({ project, windows }) =>
    windows
      .filter(({ state }) => state === "near")
      .map(({ window, utilization, resets_at }): UsageCause => ({ cause: "usage-near", level: "immediate", state: "active", project, window, utilization, resets_at })),
  );
}

function modelCauses(models: readonly ModelRate[]): ModelCause[] {
  return models.map(({ agent, model, runs, errors, rate, replacement }) => {
    const proposals: ModelCause["proposals"] =
      replacement === null ? [] : [{ code: "other-model", effect: `model ${replacement} has a lower error rate for this agent` }];
    return { cause: "model-errors", level: "immediate", state: "active", agent, model, runs, errors, rate, replacement, proposals };
  });
}

/** Only causes of runs are in a digest; a cleared one only when it is immediate. */
function inDigest(cause: Cause, after: number): boolean {
  if (cause.cause !== "runs") return false;
  return (cause.level === "immediate" || cause.state === "active") && Date.parse(cause.last) > after;
}

/** Every cause, the cleared ones too; with `digest`, those of the digest. */
export function alertsOf(input: {
  readonly runs: readonly ProjectRuns[];
  readonly facts: readonly RequestFacts[];
  readonly imports: readonly ImportRow[];
  readonly limits: readonly ProjectLimits[];
  /** The faulty ones only. */
  readonly models: readonly ModelRate[];
  readonly now: string;
  /** `since` is null for the last 24 hours. */
  readonly digest: { readonly since: string | null } | null;
}): { readonly causes: readonly Cause[]; readonly not_compared: number } {
  const judged = runsCauses(input.runs, input.facts);
  const causes = [...judged.causes, ...secretCauses(input.imports), ...usageCauses(input.limits), ...modelCauses(input.models)];
  const { digest, now } = input;
  if (digest === null) return { causes, not_compared: judged.not_compared };
  const after = digest.since === null ? Date.parse(now) - DIGEST_HOURS * 60 * 60 * 1000 : Date.parse(digest.since);
  return { causes: causes.filter((cause) => inDigest(cause, after)), not_compared: judged.not_compared };
}

function causeLine(cause: Cause): string {
  const head = `${cause.level} ${cause.state} ${cause.cause}`;
  if (cause.cause === "secret-found") return `${head}: ${String(cause.count)} imports found a secret, the last at ${cause.last}`;
  if (cause.cause === "usage-near") return `${head}: ${cause.project} ${cause.window} ${String(cause.utilization)}`;
  if (cause.cause === "model-errors") {
    const other = cause.replacement === null ? "" : ` Proposal: ${cause.replacement}`;
    return `${head}: ${cause.agent} ${cause.model} ${String(cause.errors)} errors in ${String(cause.runs)} runs.${other}`;
  }
  const proposals = cause.proposals.map(({ code }) => code).join(", ");
  return `${head}: ${cause.project} ${cause.type} ${cause.stack} ${cause.size}: ${cause.finding} Proposals: ${proposals}`;
}

export function alertsText(causes: readonly Cause[]): string {
  return causes.map(causeLine).join("\n");
}
