import type { Plan } from "../spec/plan.ts";
import type { GateRecord } from "../state/records.ts";
import { liveSteps, type StepRecord } from "../story/steps.ts";
import type { RunRecord } from "./record.ts";

export type LotState = "planned" | "specified" | "building" | "built" | "pr_open" | "merged";

export type StatusReason =
  | "no-request"
  | "no-request-folder"
  | "landed-on-main"
  | "wave-reviewed-before-records"
  | "pr-opened"
  | "request-checked"
  | "story-started"
  | "integration-branch"
  | "request-folder"
  | "partly-built";

export interface RecordSource {
  readonly name: string;
  /** True for the main branch's records, false for an integration branch's. */
  readonly main: boolean;
  readonly steps: readonly StepRecord[];
  readonly runs: readonly RunRecord[];
  readonly gates: readonly GateRecord[];
}

export interface RequestFacts {
  readonly folder: boolean;
  readonly wave: string;
  readonly stories: readonly string[];
}

export interface BranchTip {
  readonly name: string;
  readonly tip: string;
}

/** The facts the status rules read (REQ-044/S-3), given as values. */
export interface StatusFacts {
  readonly plan: Plan;
  readonly requests: Readonly<Record<string, RequestFacts>>;
  readonly sources: readonly RecordSource[];
  readonly branches: Readonly<Record<string, readonly BranchTip[]>>;
  readonly reviews: readonly string[];
  /** The requests with an integration branch holding code that the main commit does not. */
  readonly ahead: readonly string[];
}

export interface Work {
  readonly expected: number;
  readonly done: number;
  readonly remaining: readonly string[];
  readonly lastActivity: string | null;
  readonly tokens: number;
  readonly costUsd: number;
  readonly buildUsd: number;
}

export interface RequestStatus extends Work {
  readonly state: LotState;
  readonly reason: StatusReason;
  readonly since: string | null;
  readonly url?: string;
}

export interface LotStatus extends Work {
  readonly lot: string;
  readonly state: LotState;
  readonly reason: StatusReason;
}

const ORDER: readonly LotState[] = ["planned", "specified", "building", "built", "pr_open", "merged"];
const IN_FLIGHT: readonly LotState[] = ["building", "built", "pr_open"];

function latest(values: readonly string[]): string | null {
  return values.reduce<string | null>((best, value) => (best === null || value > best ? value : best), null);
}

function unique<T>(records: readonly T[]): T[] {
  const seen = new Set<string>();
  return records.filter((record) => {
    const key = JSON.stringify(record);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function sortedSteps(records: readonly StepRecord[]): StepRecord[] {
  return [...records].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
}

function tokenTotal(record: RunRecord): number {
  const t = record.tokens;
  return t.input + t.cache_write_5m + t.cache_write_1h + t.cache_read + t.output;
}

function latestOf(records: readonly StepRecord[], step: StepRecord["step"]): StepRecord | undefined {
  return records.filter((record) => record.step === step).at(-1);
}

function runTotals(runs: readonly RunRecord[]): Pick<Work, "tokens" | "costUsd" | "buildUsd"> {
  let tokens = 0;
  let costUsd = 0;
  let buildUsd = 0;
  for (const record of runs) {
    const cost = record.cost_computed ?? 0;
    tokens += tokenTotal(record);
    costUsd += cost;
    if (record.step !== "verify") buildUsd += cost;
  }
  return { tokens, costUsd, buildUsd };
}

/** The state of one request, and its work, from the facts. Pure. */
export function requestStatus(facts: StatusFacts, request: string): RequestStatus {
  const info = facts.requests[request] ?? { folder: false, wave: "", stories: [] };
  const storyTargets = info.stories.map((story) => `${request}/${story}`);
  const mine = (target: string): boolean => target === request || storyTargets.includes(target);

  const mainSteps = unique(facts.sources.filter((source) => source.main).flatMap((source) => source.steps.filter((record) => mine(record.target))));
  const allSteps = unique(facts.sources.flatMap((source) => source.steps.filter((record) => mine(record.target))));
  const live = liveSteps(sortedSteps(allSteps));
  const mainKeys = new Set(mainSteps.map((record) => JSON.stringify(record)));
  const runs = [...new Map(facts.sources.flatMap((source) => source.runs.filter((record) => mine(record.target))).map((record) => [record.run_id, record])).values()];
  const gates = facts.sources.flatMap((source) => source.gates.filter((record) => mine(record.target)));
  const tips = facts.branches[request] ?? [];

  const landed = (target: string): StepRecord | undefined => live.findLast((record) => record.target === target && record.step === "landed");
  const landedStories = storyTargets.filter((target) => landed(target) !== undefined);
  const allLanded = storyTargets.length > 0 && landedStories.length === storyTargets.length;
  const lastActivity = latest([...allSteps.map((record) => record.at), ...tips.map((tip) => tip.tip)]);
  const checked = latestOf(live, "request_checked");
  const checkPassed = checked?.result === "pass";
  const opened = latestOf(live, "pr_opened");
  const started = live.filter((record) => record.step === "started" && storyTargets.includes(record.target));

  const decide = (): { state: LotState; reason: StatusReason; since: string | null; url?: string } => {
    if (!info.folder) return { state: "planned", reason: "no-request-folder", since: null };
    const landedMain = storyTargets.map((target) => landed(target)).filter((record): record is StepRecord => record !== undefined && mainKeys.has(JSON.stringify(record)));
    if (!facts.ahead.includes(request) && allLanded && landedMain.length === storyTargets.length) {
      return { state: "merged", reason: "landed-on-main", since: latest(landedMain.map((record) => record.at)) };
    }
    const noRecord = allSteps.length === 0 && runs.length === 0 && gates.length === 0;
    if (noRecord && tips.length === 0 && facts.reviews.includes(info.wave)) {
      return { state: "merged", reason: "wave-reviewed-before-records", since: null };
    }
    if (opened !== undefined) return { state: "pr_open", reason: "pr-opened", since: opened.at, ...(opened.url === undefined ? {} : { url: opened.url }) };
    if (allLanded && checkPassed) return { state: "built", reason: "request-checked", since: checked.at };
    if (started.length > 0) return { state: "building", reason: "story-started", since: latest(started.map((record) => record.at)) };
    if (tips.length > 0) return { state: "building", reason: "integration-branch", since: latest(tips.map((tip) => tip.tip)) };
    return { state: "specified", reason: "request-folder", since: null };
  };
  const decision = decide();

  const open = info.stories.filter((_, index) => landed(storyTargets[index] ?? "") === undefined);
  const next: Record<LotState, string[]> = {
    planned: ["specs"],
    specified: [],
    building: [],
    built: ["pull request"],
    pr_open: ["merge"],
    merged: [],
  };
  let remaining: string[];
  if (decision.state === "merged") remaining = [];
  else if (decision.state === "planned") remaining = ["specs"];
  else {
    remaining = [...open, ...next[decision.state]];
    if (allLanded && !checkPassed && decision.state !== "pr_open") remaining.push("request check");
  }

  return { ...decision, expected: info.stories.length, done: landedStories.length, remaining, lastActivity, ...runTotals(runs) };
}

/** The state of one lot, and the sums of its requests' work. Pure. */
export function lotStatus(facts: StatusFacts, lotId: string): LotStatus {
  const requests = facts.plan.lots.find((lot) => lot.id === lotId)?.requests ?? [];
  const statuses = requests.map((request) => ({ request, status: requestStatus(facts, request) }));
  const sum = (pick: (status: RequestStatus) => number): number => statuses.reduce((total, { status }) => total + pick(status), 0);
  const work: Work = {
    expected: sum((status) => status.expected),
    done: sum((status) => status.done),
    remaining: statuses.flatMap(({ request, status }) => status.remaining.map((item) => `${request}/${item}`)),
    lastActivity: latest(statuses.flatMap(({ status }) => (status.lastActivity === null ? [] : [status.lastActivity]))),
    tokens: sum((status) => status.tokens),
    costUsd: sum((status) => status.costUsd),
    buildUsd: sum((status) => status.buildUsd),
  };

  const least = statuses.reduce<RequestStatus | undefined>((best, { status }) => (best === undefined || ORDER.indexOf(status.state) < ORDER.indexOf(best.state) ? status : best), undefined);
  if (least === undefined) return { lot: lotId, state: "planned", reason: "no-request", ...work };
  const behind = least.state === "planned" || least.state === "specified";
  if (behind && statuses.some(({ status }) => ORDER.indexOf(status.state) > ORDER.indexOf("specified"))) {
    return { lot: lotId, state: "building", reason: "partly-built", ...work };
  }
  return { lot: lotId, state: least.state, reason: least.reason, ...work };
}

/** The lots being built, checked or waiting for a merge, in the order given. Pure. */
export function inFlight(statuses: readonly LotStatus[]): LotStatus[] {
  return statuses.filter((status) => IN_FLIGHT.includes(status.state));
}

/** The requests of `unread` that would be `merged` if no branch of theirs held code: their state cannot be told. Pure (REQ-083/S-4). */
export function undecidedMerges(facts: StatusFacts, unread: readonly string[]): string[] {
  return unread.filter((request) => !facts.ahead.includes(request) && requestStatus(facts, request).state === "merged");
}
