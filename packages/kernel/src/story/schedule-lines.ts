import { WAITING } from "./machine-turn.ts";
import { planLines } from "./schedule-format.ts";
import type { SchedulePlan } from "./schedule-plan.ts";
import type { EndedUnit, ResultProblem, ScheduleResult, StartedUnit } from "./schedule-stop.ts";

const BLOCKING = ["no-progress", "cap", "failed"];

export function startedLine(unit: StartedUnit): string {
  return `started ${unit.request} ${unit.stage}: fx ${unit.command.join(" ")}`;
}

/** The line of a unit whose command waits for the turn of the machine, from the last whole line of `errors` that says so; undefined when it is the line `told` already. Pure. */
export function turnWaitLine(unit: Pick<StartedUnit, "request" | "stage">, errors: string, told?: string): string | undefined {
  const found = errors.split("\n").slice(0, -1).findLast((candidate) => candidate.startsWith(WAITING));
  const line = found === undefined ? undefined : `${unit.request} ${unit.stage} is ${found}`;
  return line === told ? undefined : line;
}

function outputLine(label: string, text: string): string[] {
  const shown = text.trimEnd();
  return shown === "" ? [] : [`  ${label}: ${shown}`];
}

/** The line of an ended unit, then (for a unit that blocks its request) the non-empty lines of its output. Pure. */
export function endedLines(unit: EndedUnit): string[] {
  const head = `ended ${unit.request} ${unit.stage}: `;
  const output = unit.output ?? { stdout: "", stderr: "" };
  const shown = [...outputLine("stdout", output.stdout), ...outputLine("stderr", output.stderr)];
  if (unit.blocks === true) return [`${head}blocked: ${unit.reason}`, ...shown];
  if (!BLOCKING.includes(unit.reason)) return [`${head}${unit.reason}`];
  const exit = unit.exit === null ? "-" : String(unit.exit);
  return [`${head}blocked: ${unit.reason}, exit ${exit}`, ...shown];
}

export function resultProblemLine(problem: ResultProblem): string {
  const where = problem.path === undefined ? "" : `${problem.path}${problem.line === undefined ? "" : `:${String(problem.line)}`} `;
  return `${where}${problem.code} ${problem.message}`;
}

/** The lines after a run: the requests that wait, as `fx schedule plan` shows them, then the outcome. Pure. */
export function summaryLines(result: ScheduleResult): string[] {
  const waiting = result.plan === null ? [] : planLines(result.plan).filter((line) => /^\d+\. \S+ \S+ wait: /.test(line));
  const head = waiting.length === 0 ? [] : ["waiting:", ...waiting.map((line) => `  ${line}`)];
  return [...head, `schedule ${result.outcome}: ${String(result.started.length)} started, ${String(result.ended.length)} ended`];
}

/** The earliest `until` among the requests whose first reason is a pause, their own or another's (`quota`). Pure. */
export function earliestPause(plan: SchedulePlan): string | null {
  const untils = plan.entries.flatMap((entry) => {
    const [first] = entry.reasons;
    if (first?.detail === undefined) return [];
    if (first.code === "quota") return [first.detail.replace(/^until /, "")];
    return first.code === "paused" ? [first.detail] : [];
  });
  const sorted = untils.sort((a, b) => Date.parse(a) - Date.parse(b));
  return sorted[0] ?? null;
}

/** The latest `at` of the records whose target is the request or one of its stories. Pure. */
export function latestAt(records: readonly { readonly target: string; readonly at: string }[], request: string): string | undefined {
  let latest: string | undefined;
  let latestTime = Number.NEGATIVE_INFINITY;
  for (const record of records) {
    if (record.target !== request && !record.target.startsWith(`${request}/`)) continue;
    const time = Date.parse(record.at);
    if (Number.isNaN(time) || time <= latestTime) continue;
    latest = record.at;
    latestTime = time;
  }
  return latest;
}

/** The latest `at` of the `scheduled` records of a build or an acceptance. Pure. */
export function lastTestStart(records: readonly { readonly step: string; readonly stage?: string | undefined; readonly at: string }[]): string | undefined {
  const starts = records.filter((record) => record.step === "scheduled" && (record.stage === "build" || record.stage === "acceptance"));
  return starts.map((record) => record.at).filter((at) => !Number.isNaN(Date.parse(at))).sort((a, b) => Date.parse(b) - Date.parse(a))[0];
}

export interface CommandEntry {
  readonly pid: number;
  readonly startedAt: string;
  readonly command: string;
  readonly scheduled: boolean;
  readonly start?: string;
}

/** One `<pid>.json` of `.fx/scheduler/commands`; `undefined` when the text is not `{ pid, startedAt, command, scheduled }`. Pure. */
export function parseCommandEntry(text: string): CommandEntry | undefined {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (typeof data !== "object" || data === null || Array.isArray(data)) return undefined;
  const { pid, startedAt, command, scheduled, start } = data as Record<string, unknown>;
  if (typeof pid !== "number" || !Number.isInteger(pid) || pid <= 0) return undefined;
  if (typeof startedAt !== "string" || typeof command !== "string" || typeof scheduled !== "boolean") return undefined;
  if (start !== undefined && typeof start !== "string") return undefined;
  return { pid, startedAt, command, scheduled, ...(start === undefined ? {} : { start }) };
}

/** The latest `scheduled` or `schedule_ended` record of each request, by request. Pure. */
export function latestOfRequests<T extends { readonly target: string; readonly step: string }>(records: readonly T[]): Map<string, T> {
  const latest = new Map<string, T>();
  for (const record of records) {
    if ((record.step === "scheduled" || record.step === "schedule_ended") && /^REQ-\d{3,}$/.test(record.target)) latest.set(record.target, record);
  }
  return latest;
}
