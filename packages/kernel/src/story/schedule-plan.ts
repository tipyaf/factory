import { type Footprint, overlapOf } from "./footprint.ts";
import { takesMain, type ScheduleStage, type Standing, type Unit } from "./schedule.ts";
import { type Backlog, latestPause, rankOrder } from "./schedule-world.ts";

/** A request of the world: what the plan reads of it. */
export interface WorldRequest {
  readonly request: string;
  readonly standing: Standing;
  readonly footprint: Footprint;
  /** The layers the stories could run in parallel; shown, never read by a decision. */
  readonly groups: readonly (readonly string[])[];
  readonly delivered: boolean;
  readonly inFlight: boolean;
  readonly ignored: boolean;
  readonly baseMoved: readonly string[];
  readonly pausedUntil?: string;
  readonly held: boolean;
  readonly blocked?: string;
}

/** A stage command running now; `request` is `null` for a command a person started. */
export interface RunningCommand {
  readonly request: string | null;
  readonly exclusive: boolean;
  /** A command with no stage holds other requests by its files. */
  readonly stage?: ScheduleStage;
  readonly label?: string;
}

export interface TickInput {
  readonly requests: readonly WorldRequest[];
  readonly backlog: Backlog;
  readonly ceiling: number;
  readonly running: readonly RunningCommand[];
  readonly now: string;
  readonly openPr: boolean;
}

export interface PlanReason {
  readonly code: string;
  readonly detail?: string;
}

export type Decision = "delivered" | "ignored" | "start" | "wait";

export interface PlanEntry {
  readonly request: string;
  readonly stage: ScheduleStage | null;
  readonly decision: Decision;
  readonly reasons: readonly PlanReason[];
  readonly groups: readonly (readonly string[])[];
}

export interface Deviation {
  readonly request: string;
  readonly reason: string;
  readonly ahead: string;
}

export interface SchedulePlan {
  readonly entries: readonly PlanEntry[];
  readonly start: readonly Unit[];
  readonly deviations: readonly Deviation[];
  readonly delivered: readonly string[];
  readonly ignored: readonly string[];
}

const FOOTPRINT_STAGES: readonly ScheduleStage[] = ["build", "acceptance", "pr"];
const DEPARTURES = ["after", "overlap", "base-moved", "paused", "ceiling", "exclusive"];

function reason(code: string, detail?: string): PlanReason {
  return detail === undefined ? { code } : { code, detail };
}

function reasonText(item: PlanReason): string {
  return item.detail === undefined ? item.code : `${item.code} ${item.detail}`;
}

/** The reasons that describe the request itself. */
function ownReasons(item: WorldRequest, running: readonly RunningCommand[]): PlanReason[] {
  const reasons: PlanReason[] = [];
  if (running.some((command) => command.request === item.request)) reasons.push(reason("running"));
  if (item.held) reasons.push(reason("held"));
  if (item.blocked !== undefined) reasons.push(reason("blocked", item.blocked));
  const { wait } = item.standing;
  if (wait?.kind === "human") reasons.push(reason("human", wait.what));
  else if (wait?.kind === "failed") reasons.push(reason("failed", wait.target));
  else if (wait?.kind === "merge") reasons.push(reason("merge"));
  return reasons;
}

function afterReasons(item: WorldRequest, backlog: Backlog, byId: ReadonlyMap<string, WorldRequest>, now: string): PlanReason[] {
  const reasons: PlanReason[] = [];
  for (const id of backlog.after[item.request] ?? []) {
    const waited = byId.get(id);
    if (waited?.delivered === true) continue;
    const suffix = waited === undefined ? "" : waited.blocked !== undefined || waited.held ? " (blocked)" : waited.ignored ? " (ignored)" : "";
    reasons.push(reason("after", `${id}${suffix}`));
  }
  if (item.pausedUntil !== undefined && latestPause([item.pausedUntil], now) !== undefined) reasons.push(reason("paused", item.pausedUntil));
  return reasons;
}

function overlapDetail(other: string, mine: Footprint, theirs: Footprint): PlanReason | undefined {
  const overlap = overlapOf(mine, theirs);
  if (overlap.kind === "none") return undefined;
  return reason("overlap", `${other} (${overlap.kind === "unknown" ? "unknown" : overlap.files.join(", ")})`);
}

/** The exclusive command or chosen unit that holds a request back, or the ceiling; `undefined` when there is room. */
function capacityReason(unit: Unit, running: readonly RunningCommand[], chosen: readonly Unit[], ceiling: number): PlanReason | undefined {
  const runningName = (command: RunningCommand): string => command.request ?? command.label ?? "unknown";
  if (unit.exclusive) {
    const first = running[0];
    if (first !== undefined) return reason("exclusive", runningName(first));
    if (chosen[0] !== undefined) return reason("exclusive", chosen[0].request);
  } else {
    const command = running.find((item) => item.exclusive);
    if (command !== undefined) return reason("exclusive", runningName(command));
    const exclusive = chosen.find((item) => item.exclusive);
    if (exclusive !== undefined) return reason("exclusive", exclusive.request);
  }
  return running.length + chosen.length >= ceiling ? reason("ceiling", String(ceiling)) : undefined;
}

/** One tick of the scheduler: what starts now and why each other request does not. Pure. */
export function planTick(input: TickInput): SchedulePlan {
  const { requests, backlog, ceiling, running, now, openPr } = input;
  const byId = new Map(requests.map((item) => [item.request, item]));
  const ranked = rankOrder(backlog, requests.map((item) => item.request)).flatMap((id) => {
    const item = byId.get(id);
    return item === undefined ? [] : [item];
  });
  const chosen: Unit[] = [];
  const entries: PlanEntry[] = [];

  for (const item of ranked) {
    const base = { request: item.request, groups: item.groups };
    if (item.delivered) {
      entries.push({ ...base, stage: null, decision: "delivered", reasons: [] });
      continue;
    }
    if (item.ignored) {
      entries.push({ ...base, stage: null, decision: "ignored", reasons: [reason("no-records")] });
      continue;
    }
    const { unit, current } = item.standing;
    const reasons = [...ownReasons(item, running), ...afterReasons(item, backlog, byId, now)];
    if (unit !== null) {
      if (unit.stage === "pr" && !takesMain(unit) && !openPr) reasons.push(reason("needs-open-pr"));
      if (FOOTPRINT_STAGES.includes(unit.stage)) {
        for (const other of ranked) {
          if (other.request === item.request) continue;
          // Of two requests in flight, only the worse ranked one waits for the other.
          const outranked = item.inFlight && ranked.indexOf(other) > ranked.indexOf(item);
          const holds =
            (other.inFlight && !outranked) ||
            running.some((command) => command.request === other.request && (command.stage === undefined || FOOTPRINT_STAGES.includes(command.stage))) ||
            chosen.some((started) => started.request === other.request && FOOTPRINT_STAGES.includes(started.stage));
          const found = holds ? overlapDetail(other.request, item.footprint, other.footprint) : undefined;
          if (found !== undefined) reasons.push(found);
        }
        const [moved] = item.baseMoved;
        if (moved !== undefined && !takesMain(unit)) reasons.push(reason("base-moved", moved));
      }
      if (reasons.length === 0) {
        const full = capacityReason(unit, running, chosen, ceiling);
        if (full !== undefined) reasons.push(full);
      }
    }
    const stage = unit?.stage ?? current;
    if (unit !== null && reasons.length === 0) {
      chosen.push(unit);
      entries.push({ ...base, stage, decision: "start", reasons });
    } else {
      entries.push({ ...base, stage, decision: "wait", reasons });
    }
  }

  const deviations: Deviation[] = [];
  entries.forEach((entry, index) => {
    if (entry.decision !== "start") return;
    for (const above of entries.slice(0, index)) {
      const [first] = above.reasons;
      if (above.decision !== "wait" || first === undefined || !DEPARTURES.includes(first.code)) continue;
      deviations.push({ request: above.request, reason: reasonText(first), ahead: entry.request });
    }
  });

  return {
    entries,
    start: chosen,
    deviations,
    delivered: entries.filter((entry) => entry.decision === "delivered").map((entry) => entry.request),
    ignored: entries.filter((entry) => entry.decision === "ignored").map((entry) => entry.request),
  };
}
