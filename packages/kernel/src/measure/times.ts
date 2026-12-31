import type { StepRecord } from "../story/steps.ts";
import { median } from "./report.ts";

export const TIMES_FILE = ".factory/state/times.jsonl";

const STEP_ORDER = ["adopt", "red", "green", "review", "fix", "land"] as const;

export type TimedStep = (typeof STEP_ORDER)[number];

/** One line of `times.jsonl` (REQ-081/S-3). */
export interface StepTime {
  /** End of the step, UTC. */
  readonly at: string;
  readonly level: string;
  readonly target: string;
  readonly step: TimedStep;
  readonly ok: boolean;
  readonly wall_ms: number;
  /** Of which the computer slept. */
  readonly asleep_ms: number;
  /** Awake time in agent runs. */
  readonly agents_ms: number;
  /** Awake time in sandboxed commands. */
  readonly checks_ms: number;
}

/** Times of the same clock as the ticks. */
export interface Span {
  readonly from: number;
  readonly to: number;
}

const SLEEP_GAP_MS = 60_000;
const TICK_MS = 1_000;

/** The parts of the ticks where the computer slept: a gap above 60 seconds, less one tick. */
function sleeps(ticks: readonly number[]): Span[] {
  return ticks.slice(1).flatMap((to, index) => {
    const before = ticks[index] ?? to;
    return to - before > SLEEP_GAP_MS ? [{ from: before + TICK_MS, to }] : [];
  });
}

const length = (spans: readonly Span[]): number => spans.reduce((sum, span) => sum + span.to - span.from, 0);

export function asleepMs(ticks: readonly number[]): number {
  return length(sleeps(ticks));
}

/** The spans as one set of separate spans, in order. */
function union(spans: readonly Span[]): Span[] {
  const merged: Span[] = [];
  for (const span of [...spans].sort((a, b) => a.from - b.from)) {
    const last = merged.at(-1);
    if (last === undefined || span.from > last.to) merged.push(span);
    else merged[merged.length - 1] = { from: last.from, to: Math.max(last.to, span.to) };
  }
  return merged;
}

function awakeMs(spans: readonly Span[], asleep: readonly Span[]): number {
  const merged = union(spans);
  const slept = merged.flatMap((span) => asleep.map((sleep) => Math.max(0, Math.min(span.to, sleep.to) - Math.max(span.from, sleep.from))));
  return length(merged) - slept.reduce((sum, ms) => sum + ms, 0);
}

/** Time that an agent and a command share counts for the agent only, so the parts never pass the wall time. */
export function splitTime(ticks: readonly number[], agents: readonly Span[], checks: readonly Span[]): { readonly asleep_ms: number; readonly agents_ms: number; readonly checks_ms: number } {
  const asleep = sleeps(ticks);
  const agentsMs = awakeMs(agents, asleep);
  return { asleep_ms: length(asleep), agents_ms: agentsMs, checks_ms: awakeMs([...agents, ...checks], asleep) - agentsMs };
}

export interface TimesFigures {
  readonly total_ms: number;
  readonly agents_ms: number;
  readonly checks_ms: number;
  readonly other_ms: number;
}

export interface StoryTimes {
  readonly target: string;
  readonly landed_at?: string;
  readonly measured: boolean;
  readonly wall_ms: number;
  readonly asleep_ms: number;
  readonly agents_ms: number;
  readonly checks_ms: number;
  readonly other_ms: number;
}

export interface StepTotals {
  readonly step: TimedStep;
  readonly count: number;
  readonly agents_ms: number;
  readonly checks_ms: number;
  readonly other_ms: number;
}

export interface TimesGroup {
  readonly name: "all" | "before" | "since";
  readonly count: number;
  readonly mean: TimesFigures;
  readonly median: TimesFigures;
}

export interface TimesReport {
  readonly stories: readonly StoryTimes[];
  readonly steps: readonly StepTotals[];
  readonly groups: readonly TimesGroup[];
  readonly not_measured: number;
  /** Since less before, of the means; only with `since`, when both groups have a story. */
  readonly difference?: TimesFigures;
}

const sum = (lines: readonly StepTime[], part: "wall_ms" | "asleep_ms" | "agents_ms" | "checks_ms"): number => lines.reduce((total, line) => total + line[part], 0);

function parts(lines: readonly StepTime[]): { readonly wall_ms: number; readonly asleep_ms: number; readonly agents_ms: number; readonly checks_ms: number; readonly other_ms: number } {
  const [wall_ms, asleep_ms, agents_ms, checks_ms] = [sum(lines, "wall_ms"), sum(lines, "asleep_ms"), sum(lines, "agents_ms"), sum(lines, "checks_ms")];
  return { wall_ms, asleep_ms, agents_ms, checks_ms, other_ms: wall_ms - asleep_ms - agents_ms - checks_ms };
}

function figures(of: (part: keyof TimesFigures) => number): TimesFigures {
  return { total_ms: of("total_ms"), agents_ms: of("agents_ms"), checks_ms: of("checks_ms"), other_ms: of("other_ms") };
}

function groupOf(name: TimesGroup["name"], stories: readonly StoryTimes[]): TimesGroup {
  const each = stories.map((story): TimesFigures => ({ total_ms: story.wall_ms - story.asleep_ms, agents_ms: story.agents_ms, checks_ms: story.checks_ms, other_ms: story.other_ms }));
  const values = (part: keyof TimesFigures): number[] => each.map((story) => story[part]);
  const mean = figures((part) => Math.round(values(part).reduce((total, ms) => total + ms, 0) / Math.max(1, each.length)));
  return { name, count: each.length, mean, median: figures((part) => Math.round(median(values(part)) ?? 0)) };
}

/** The times by story and by step, and the figures of the measured stories (REQ-081/S-3). */
export function buildTimes(times: readonly StepTime[], steps: readonly StepRecord[], options: { readonly since?: string; readonly target?: string }): TimesReport {
  const { since, target } = options;
  const selected = (item: { readonly target: string }): boolean => target === undefined || item.target === target || item.target.startsWith(`${target}/`);
  const lines = times.filter(selected);
  const landed = new Map(steps.filter((record) => record.step === "landed" && selected(record)).map((record) => [record.target, record.at]));
  const stories = [...new Set(lines.map((line) => line.target))].sort().map((story): StoryTimes => {
    const own = lines.filter((line) => line.target === story);
    const landedAt = landed.get(story);
    const measured = own.some((line) => line.step === "red") && own.some((line) => line.step === "land" && line.ok);
    return { target: story, ...(landedAt === undefined ? {} : { landed_at: landedAt }), measured, ...parts(own) };
  });
  const totals = STEP_ORDER.flatMap((step): StepTotals[] => {
    const own = lines.filter((line) => line.step === step);
    if (own.length === 0) return [];
    const { agents_ms, checks_ms, other_ms } = parts(own);
    return [{ step, count: own.length, agents_ms, checks_ms, other_ms }];
  });
  const measured = stories.filter((story) => story.measured);
  const known = new Set(measured.map((story) => story.target));
  const report = { stories, steps: totals, not_measured: [...landed.keys()].filter((story) => !known.has(story)).length };
  if (since === undefined) return { ...report, groups: [groupOf("all", measured)] };
  const dated = (after: boolean): StoryTimes[] => measured.filter((story) => story.landed_at !== undefined && Date.parse(story.landed_at) >= Date.parse(since) === after);
  const [before, later] = [groupOf("before", dated(false)), groupOf("since", dated(true))];
  const difference = before.count === 0 || later.count === 0 ? {} : { difference: figures((part) => later.mean[part] - before.mean[part]) };
  return { ...report, groups: [before, later], ...difference };
}

const minutes = (ms: number): string => String(Math.round(ms / 6_000) / 10);

const shownParts = (item: { readonly agents_ms: number; readonly checks_ms: number; readonly other_ms: number }): string =>
  `agents ${minutes(item.agents_ms)}, checks ${minutes(item.checks_ms)}, other ${minutes(item.other_ms)}`;

const shownFigures = (item: TimesFigures): string => `total ${minutes(item.total_ms)}, ${shownParts(item)}`;

/** The report as text, in minutes. */
export function formatTimes(report: TimesReport): string {
  const lines = ["Times in minutes."];
  for (const story of report.stories) {
    const total = minutes(story.wall_ms - story.asleep_ms);
    lines.push(`${story.target}: total ${total}, ${shownParts(story)}, asleep ${minutes(story.asleep_ms)}${story.measured ? "" : " (not measured)"}`);
  }
  for (const step of report.steps) lines.push(`step ${step.step}: ${String(step.count)} times, ${shownParts(step)}`);
  for (const group of report.groups) {
    lines.push(`${group.name}: ${String(group.count)} stories, mean ${shownFigures(group.mean)}; median ${shownFigures(group.median)}`);
  }
  if (report.difference !== undefined) lines.push(`difference of the means: ${shownFigures(report.difference)}`);
  lines.push(`not measured: ${String(report.not_measured)}`);
  return lines.join("\n") + "\n";
}
