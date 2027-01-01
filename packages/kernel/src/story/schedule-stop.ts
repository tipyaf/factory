import type { MachineFacts } from "./schedule-plan.ts";
import type { LeaseHooks } from "../loop/schedule-lock.ts";
import { SCHEDULE_STAGES, type ScheduleStage, type Standing, type Unit } from "./schedule.ts";
import type { SchedulePlan } from "./schedule-plan.ts";

export const SCHEDULED_BY_ENV = "FACTORY_SCHEDULED_BY";
export const STOP_GRACE_MS = 10_000;
export const STOP_KILL_WAIT_MS = 5_000;

const DEFER_MS = 60_000;
const CLOCK_JUMP_MS = 60_000;
const AFTER_SLEEP_MS = 300_000;

export interface RunOptions {
  readonly openPr: boolean;
  readonly wait: boolean;
  readonly maxStarts: number;
  /** `--accept-state`: the record files as found are the new base (REQ-074/S-5). */
  readonly acceptState?: boolean;
}

export interface ChildExit {
  readonly exit: number | null;
  readonly signal: string | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly error?: string;
}

export interface Child {
  readonly pid: number | undefined;
  wait(): Promise<ChildExit>;
}

/** The descriptors a child writes its output to. */
export interface OutputFds {
  readonly stdout: number;
  readonly stderr: number;
}

export interface Ports {
  now(): number;
  /** The facts of the machine; without them the tick holds nothing for it (REQ-086/S-2). */
  machine?(): Promise<MachineFacts | undefined>;
  sleep(ms: number): Promise<void>;
  readonly entry: { readonly execPath: string; readonly script: string };
  spawn(input: { readonly argv: readonly string[]; readonly env: Readonly<Record<string, string | undefined>>; readonly cwd: string; readonly output?: OutputFds }): Child;
  killGroup(pid: number, signal: string): void;
  childAlive(pid: number): boolean;
  readonly hooks: LeaseHooks;
  signals(handler: (signal: string) => void): () => void;
}

export interface ChildEntry {
  readonly request: string;
  readonly stage: ScheduleStage;
  readonly argv: readonly string[];
  readonly pid: number;
  readonly startedAt: string;
  readonly output?: { readonly stdout: string; readonly stderr: string };
  /** Absent until the process table was read after the spawn, and from an older `fx`. */
  readonly start?: string;
}

export type EndReason = "done" | "no-progress" | "paused" | "cap" | "failed" | "stopped" | "lost";

export interface ResultProblem {
  readonly code: string;
  readonly message: string;
  readonly path?: string;
  readonly line?: number;
}

export interface StartedUnit {
  readonly request: string;
  readonly stage: ScheduleStage;
  readonly command: readonly string[];
}

export interface EndedUnit {
  readonly request: string;
  readonly stage: ScheduleStage;
  readonly exit: number | null;
  readonly reason: EndReason;
  readonly codes?: readonly string[];
  readonly output?: { readonly stdout: string; readonly stderr: string };
  /** A `lost` end that blocks its request. */
  readonly blocks?: boolean;
}

export interface ScheduleResult {
  readonly outcome: "idle" | "stopped" | "refused" | "max-starts" | "lost" | "updated";
  readonly started: readonly StartedUnit[];
  readonly ended: readonly EndedUnit[];
  readonly pausedUntil: string | null;
  readonly problems: readonly ResultProblem[];
  readonly plan: SchedulePlan | null;
}

export interface EndClass {
  readonly reason: EndReason;
  readonly codes?: readonly string[];
}

export function classifyEnd(input: {
  readonly exit: number | null;
  readonly progress: boolean;
  readonly pausedUntil?: string | null | undefined;
  readonly capReached: boolean;
  readonly stopped: boolean;
  /** How long ago the clock jumped while the child ran. */
  readonly sinceJumpMs?: number | undefined;
}): EndClass {
  if (input.stopped) return { reason: "stopped" };
  if (input.exit === 0) return { reason: input.progress ? "done" : "no-progress" };
  if (input.pausedUntil !== undefined && input.pausedUntil !== null) return { reason: "paused", codes: ["USAGE_LIMIT"] };
  if (input.capReached) return { reason: "cap", codes: ["COST_CAP_REACHED"] };
  const slept = input.sinceJumpMs !== undefined && input.sinceJumpMs < AFTER_SLEEP_MS;
  return { reason: slept ? "lost" : "failed" };
}

/** Whether the computer slept while a child ran, between the last turn of the loop (or its later start) and now. */
export function clockJumped(previous: number, startedAt: number, now: number): boolean {
  return now - Math.max(previous, startedAt) > CLOCK_JUMP_MS;
}

/** Whether the records show that the stage of an end nobody saw has passed; unknown (no current stage read) is not. */
export function stagePassed(stage: ScheduleStage, current: ScheduleStage | null | undefined): boolean {
  return current !== undefined && current !== stage;
}

export function madeProgress(before: Standing, after: Standing): boolean {
  if (before.current !== after.current) return true;
  if (before.current !== null && before.states[before.current] !== after.states[before.current]) return true;
  return JSON.stringify(before.unit?.argv ?? null) !== JSON.stringify(after.unit?.argv ?? null);
}

function storyNumber(id: string): number {
  return Number(/(\d+)$/.exec(id)?.[1] ?? 0);
}

export function capTargets(request: string, stories: readonly { readonly id: string; readonly landed: boolean }[]): string[] {
  const open = stories.filter((story) => !story.landed).sort((a, b) => storyNumber(a.id) - storyNumber(b.id));
  return [request, ...open.map((story) => `${request}/${story.id}`)];
}

export function maxStartsVerdict(input: {
  readonly maxStarts: number;
  readonly started: number;
  readonly left: number;
}): { readonly outcome: "idle" } | { readonly outcome: "max-starts"; readonly problem: ResultProblem } | undefined {
  if (input.started < input.maxStarts) return undefined;
  if (input.left === 0) return { outcome: "idle" };
  return {
    outcome: "max-starts",
    problem: { code: "SCHEDULE_MAX_STARTS", message: `${String(input.started)} units started; run fx schedule run again to go on` },
  };
}

export function deferral(input: {
  readonly request: string;
  readonly lastRecordAt?: string | undefined;
  readonly ownEndedAt?: string | undefined;
  readonly now: number;
}): { readonly ageMs: number; readonly waitMs: number; readonly line: string } | undefined {
  if (input.lastRecordAt === undefined) return undefined;
  const written = Date.parse(input.lastRecordAt);
  if (Number.isNaN(written)) return undefined;
  const ageMs = Math.max(0, input.now - written);
  if (ageMs >= DEFER_MS) return undefined;
  if (input.ownEndedAt !== undefined && written <= Date.parse(input.ownEndedAt)) return undefined;
  return {
    ageMs,
    waitMs: DEFER_MS - ageMs,
    line: `deferred ${input.request}: written ${String(Math.floor(ageMs / 1000))} s ago by another command`,
  };
}

export type StopAnswer = "none" | "done" | "term" | "kill" | "give-up" | "wait";

export function stopStep(input: {
  readonly marker: boolean;
  readonly signals: number;
  readonly termAt?: number | undefined;
  readonly killAt?: number | undefined;
  readonly running: number;
  readonly now: number;
}): StopAnswer {
  if (!input.marker && input.signals === 0) return "none";
  if (input.running === 0) return "done";
  if (input.killAt !== undefined) return input.now - input.killAt >= STOP_KILL_WAIT_MS ? "give-up" : "wait";
  if (input.termAt === undefined) return "term";
  return input.signals >= 2 || input.now - input.termAt >= STOP_GRACE_MS ? "kill" : "wait";
}

export function childrenText(token: string, children: readonly ChildEntry[]): string {
  return `${JSON.stringify({ format: 1, token, children }, null, 2)}\n`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function childOf(value: unknown): ChildEntry | undefined {
  if (!isRecord(value)) return undefined;
  const { request, stage, argv, pid, startedAt, output, start } = value;
  if (start !== undefined && typeof start !== "string") return undefined;
  if (typeof request !== "string" || !/^REQ-\d{3,}$/.test(request)) return undefined;
  if (typeof stage !== "string" || !(SCHEDULE_STAGES as readonly string[]).includes(stage)) return undefined;
  if (!Array.isArray(argv) || !argv.every((item): item is string => typeof item === "string")) return undefined;
  if (typeof pid !== "number" || !Number.isInteger(pid) || pid <= 0) return undefined;
  if (typeof startedAt !== "string" || !isIsoTime(startedAt)) return undefined;
  const child = { request, stage: stage as ScheduleStage, argv, pid, startedAt, ...(start === undefined ? {} : { start }) };
  if (output === undefined) return child;
  if (!isRecord(output)) return undefined;
  const { stdout, stderr } = output;
  if (typeof stdout !== "string" || typeof stderr !== "string") return undefined;
  return { ...child, output: { stdout, stderr } };
}

export function parseChildren(text: string): { readonly token: string; readonly children: ChildEntry[] } | undefined {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!isRecord(data) || data["format"] !== 1) return undefined;
  const { token, children } = data;
  if (typeof token !== "string" || !/^[0-9a-f]{32}$/i.test(token)) return undefined;
  if (!Array.isArray(children)) return undefined;
  const parsed: ChildEntry[] = [];
  for (const item of children) {
    const child = childOf(item);
    if (child === undefined) return undefined;
    parsed.push(child);
  }
  return { token, children: parsed };
}

function childProblem(child: ChildEntry): ResultProblem {
  return {
    code: "SCHEDULE_CHILD_RUNNING",
    message: `a child of an earlier scheduler is still running: ${child.request} ${child.stage} (pid ${String(child.pid)}); wait for it or run with --wait`,
  };
}

export interface LatestRecord {
  readonly request: string;
  readonly step: string;
  readonly stage: ScheduleStage;
  readonly command: readonly string[];
}

export interface UnitEnd {
  readonly request: string;
  readonly stage: ScheduleStage;
  readonly command: readonly string[];
}

function requestNumber(request: string): number {
  return Number(request.slice(4));
}

export function recoverChildren(input: {
  readonly children: readonly ChildEntry[];
  readonly alive: readonly number[];
  readonly latest: readonly LatestRecord[];
}): { readonly running: ChildEntry[]; readonly problems: ResultProblem[]; readonly ends: UnitEnd[] } {
  const running = input.children.filter((child) => input.alive.includes(child.pid));
  const ends = new Map<string, UnitEnd>();
  for (const record of input.latest) {
    if (record.step !== "scheduled") continue;
    const own = input.children.filter((child) => child.request === record.request);
    if (own.some((child) => input.alive.includes(child.pid))) continue;
    const gone = own[0];
    ends.set(
      record.request,
      gone === undefined
        ? { request: record.request, stage: record.stage, command: [...record.command] }
        : { request: gone.request, stage: gone.stage, command: [...gone.argv] },
    );
  }
  return {
    running,
    problems: running.map(childProblem),
    ends: [...ends.values()].sort((a, b) => requestNumber(a.request) - requestNumber(b.request)),
  };
}

export function spawnRequest(input: {
  readonly unit: Unit;
  readonly root: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly token: string;
}): { readonly argv: string[]; readonly cwd: string; readonly env: Record<string, string | undefined> } {
  return { argv: [...input.unit.argv], cwd: input.root, env: { ...input.env, [SCHEDULED_BY_ENV]: input.token } };
}

export function scheduleDocument(result: ScheduleResult): {
  readonly outcome: ScheduleResult["outcome"];
  readonly started: ScheduleResult["started"];
  readonly ended: readonly EndedUnit[];
  readonly pausedUntil: string | null;
  readonly plan: SchedulePlan | null;
  readonly problems: ScheduleResult["problems"];
} {
  const ended = result.ended.map((entry): EndedUnit => {
    if (entry.reason === "failed" || entry.reason === "no-progress") return entry;
    return {
      request: entry.request,
      stage: entry.stage,
      exit: entry.exit,
      reason: entry.reason,
      ...(entry.codes === undefined ? {} : { codes: entry.codes }),
      ...(entry.blocks === true && entry.output !== undefined ? { output: entry.output } : {}),
    };
  });
  const plan =
    result.plan === null
      ? null
      : {
          entries: result.plan.entries,
          start: result.plan.start,
          deviations: result.plan.deviations,
          delivered: result.plan.delivered,
          ignored: result.plan.ignored,
        };
  return {
    outcome: result.outcome,
    started: result.started,
    ended,
    pausedUntil: result.pausedUntil,
    plan,
    problems: result.problems,
  };
}

export function scheduleExit(result: ScheduleResult): 0 | 1 {
  if (result.outcome === "updated") return result.problems.length > 0 ? 1 : 0;
  if (result.outcome !== "idle" && result.outcome !== "stopped") return 1;
  if (result.problems.length > 0) return 1;
  const blocked = result.ended.some((entry) => entry.reason === "no-progress" || entry.reason === "cap" || entry.reason === "failed" || entry.blocks === true);
  return blocked ? 1 : 0;
}

const ISO_TIME = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d):(\d\d)(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/;

/** An ISO time whose day exists (2026-02-30 does not). */
function isIsoTime(text: string): boolean {
  const match = ISO_TIME.exec(text);
  if (match === null || Number.isNaN(Date.parse(text))) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}
