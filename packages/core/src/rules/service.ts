import type { Problem } from "@factory/kernel/src/spec/read.ts";
import type { PlanEntry, ScheduleRead } from "./boundary.ts";

const MINUTE_MS = 60_000;
const IDLE_MS = 5 * MINUTE_MS;
const COPY_MS = MINUTE_MS;
const REFUSAL_DELAYS_MS = [1, 2, 5, 15].map((minutes) => minutes * MINUTE_MS);
const REFUSALS = ["refused", "max-starts", "lost", "unreadable"];
const HUMAN_CODES = ["held", "blocked", "human", "failed", "merge"];

export type CodeState = "same" | "changed" | "lockfile";

export interface Facts {
  readonly now: number;
  readonly scheduler: {
    readonly running: boolean;
    /** Null before the first run ended. */
    readonly endedAt: number | null;
    readonly outcome: string | null;
    readonly pausedUntil: number | null;
    readonly refusals: number;
    /** A state file, the backlog or the project file changed since the last run ended. */
    readonly changed: boolean;
  };
  readonly copy: {
    readonly running: boolean;
    readonly startedAt: number | null;
    /** A state file changed since the last import. */
    readonly changed: boolean;
  };
  readonly code: CodeState;
}

export type Action =
  | { readonly kind: "schedule" | "import" | "restart" | "install" }
  | { readonly kind: "wait"; readonly until?: number };

export function isRefusal(outcome: string | null): boolean {
  return outcome !== null && REFUSALS.includes(outcome);
}

/** The end of the last run as new code takes it over: it starts at once, as a service does, unless it has a refusal to wait out. */
export function takenOverEnd(outcome: string | null, endedAt: number | null): number | null {
  return isRefusal(outcome) ? endedAt : null;
}

/** When the next run of the scheduler is due. */
function scheduleDue({ now, scheduler }: Facts): number {
  const { endedAt, outcome, pausedUntil, refusals, changed } = scheduler;
  if (endedAt === null || changed || outcome === "updated") return now;
  if (isRefusal(outcome)) return endedAt + (REFUSAL_DELAYS_MS[Math.min(refusals, REFUSAL_DELAYS_MS.length) - 1] ?? MINUTE_MS);
  const latest = endedAt + IDLE_MS;
  return pausedUntil === null ? latest : Math.min(pausedUntil, latest);
}

export function nextAction(facts: Facts): Action {
  const { now, scheduler, copy, code } = facts;
  if (code !== "same") {
    if (scheduler.running || copy.running) return { kind: "wait" };
    return { kind: code === "lockfile" ? "install" : "restart" };
  }
  const due: number[] = [];
  if (!scheduler.running) {
    const at = scheduleDue(facts);
    if (at <= now) return { kind: "schedule" };
    due.push(at);
  }
  if (!copy.running && copy.changed) {
    const at = copy.startedAt === null ? now : copy.startedAt + COPY_MS;
    if (at <= now) return { kind: "import" };
    due.push(at);
  }
  return due.length === 0 ? { kind: "wait" } : { kind: "wait", until: Math.min(...due) };
}

export interface Installation {
  readonly lockfile: string;
  /** A digest of the sources. */
  readonly sources: string;
}

export function codeState(started: Installation, current: Installation): CodeState {
  if (started.lockfile !== current.lockfile) return "lockfile";
  return started.sources === current.sources ? "same" : "changed";
}

export interface Told {
  /** For each request that waits for a person, the stage and the codes last printed. */
  readonly waits: ReadonlyMap<string, string>;
  readonly nothing: boolean;
}

export const NOTHING_TOLD: Told = { waits: new Map(), nothing: false };

function humanCodes({ decision, reasons }: PlanEntry): string[] {
  if (decision !== "wait") return [];
  const codes = reasons.filter(({ code, ignored }) => HUMAN_CODES.includes(code) || (code === "after" && ignored)).map(({ code }) => code);
  return [...new Set(codes)];
}

/** The lines to print after a run; a result without a plan tells nothing new. */
export function personLines(told: Told, { outcome, plan, started }: ScheduleRead): { readonly lines: string[]; readonly told: Told } {
  if (plan === null) return { lines: [], told };
  const waits = new Map<string, string>();
  const lines: string[] = [];
  for (const entry of plan) {
    const codes = humanCodes(entry);
    const { request, stage } = entry;
    if (request === null || stage === undefined || codes.length === 0) continue;
    const what = [...(stage === null ? [] : [stage]), codes.join(",")].join(" ");
    waits.set(request, what);
    if (told.waits.get(request) !== what || started.includes(request)) lines.push(`waits for a person: ${request} ${what}`);
  }
  const nothing = outcome === "idle" && started.length === 0 && plan.every(({ decision }) => decision !== "wait");
  if (nothing && !told.nothing) lines.push("nothing to do");
  return { lines, told: { waits, nothing } };
}

/** The line of a refusal, and what to remember so that the same one is printed once. */
export function refusalLine(who: string, last: string | null, refused: boolean, codes: readonly string[]): { readonly line: string | null; readonly last: string | null } {
  if (!refused) return { line: null, last: null };
  const what = `${who} refused: ${codes.length === 0 ? "no code" : [...new Set(codes)].join(" ")}`;
  return { line: what === last ? null : what, last: what };
}

const TURN_WAIT = /^REQ-\d{3,} [a-z]+ is waiting for the machine turn: (?:unknown holder|.+ of .+, pid \d+, since \S+)$/;
const UNPRINTABLE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;

/** The lines of the scheduler that the service prints as they come: who holds the turn of the machine that a stage waits for. No other line, whatever it says. */
export function turnWaitLines(lines: readonly string[]): string[] {
  return lines.filter((line) => TURN_WAIT.test(line) && !UNPRINTABLE.test(line));
}

export function startProblems({ agentRun, checkout, listed }: { readonly agentRun: boolean; readonly checkout: string; readonly listed: readonly string[] }): Problem[] {
  if (agentRun) return [{ code: "SCHEDULE_AGENT_RUN", message: "core service cannot run inside an agent run", line: 1 }];
  if (listed.includes(checkout)) return [];
  return [{ code: "CHECKOUT_UNLISTED", message: `${checkout} is not in checkouts.yaml`, line: 1, path: checkout }];
}

export function schedulerEnv(env: Readonly<Record<string, string | undefined>>, own: readonly string[]): Record<string, string | undefined> {
  const removed = ["FX_AGENT_RUN", "FACTORY_SCHEDULED_BY", ...own];
  return { ...Object.fromEntries(Object.entries(env).filter(([name]) => !removed.includes(name))), FX_ACTOR: "orchestrator" };
}
