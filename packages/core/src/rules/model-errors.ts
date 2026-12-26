import type { RunRecord } from "@factory/kernel/src/measure/record.ts";
import { median } from "@factory/kernel/src/measure/thresholds.ts";
import { printable } from "./boundary.ts";
import { groupOf, type ProjectRuns, type RequestFacts } from "./groups.ts";
import type { LedgerEntry } from "./ledger.ts";

const ENOUGH_RUNS = 10;
const MARGIN = 0.2;
/** So that 0.3 is 0.2 above 0.1, which floating point denies. */
const ROUNDING = 1e-9;
const RECENT_DAYS = 30;
const UNKNOWN = "unknown";

export interface ModelRate {
  readonly agent: string;
  readonly model: string;
  readonly runs: number;
  readonly errors: number;
  readonly rate: number | null;
  readonly faulty: boolean;
  readonly replacement: string | null;
  readonly why: string | null;
}

interface SeenRun {
  readonly run: RunRecord;
  readonly model: string;
  /** The key of its group; null when the group is not comparable. */
  readonly group: string | null;
  readonly failed: boolean;
}

interface Totals {
  readonly agent: string;
  readonly model: string;
  readonly runs: number;
  readonly errors: number;
  readonly rate: number | null;
  readonly recent: boolean;
}

interface Input {
  readonly runs: readonly ProjectRuns[];
  readonly facts: readonly RequestFacts[];
  readonly entries: readonly LedgerEntry[];
  readonly now: string;
}

function runKey(project: string | null, run: string): string {
  return JSON.stringify([project, run]);
}

function seenRuns({ runs, facts, entries }: Input): SeenRun[] {
  const failed = new Set(
    entries
      .filter(({ source, state }) => source !== "alert" && state !== "superseded")
      .flatMap(({ project, owner }) => (owner.run === null ? [] : [runKey(project, owner.run)])),
  );
  return runs.flatMap(({ project, runs: records }) =>
    records
      .filter((run) => run.reason?.code !== "usage_limit_reached")
      .map((run) => {
        const group = groupOf({ project, run, requests: facts });
        return {
          run,
          model: run.requested_model ?? UNKNOWN,
          group: group.comparable ? JSON.stringify(group) : null,
          failed: failed.has(runKey(project, run.run_id)),
        };
      }),
  );
}

function totalsOf(agent: string, seen: readonly SeenRun[], now: string): Totals[] {
  const after = Date.parse(now) - RECENT_DAYS * 24 * 60 * 60 * 1000;
  const models = [...new Set(seen.map(({ model }) => model))].sort();
  return models.map((model) => {
    const own = seen.filter((one) => one.model === model);
    const others = seen.filter((one) => one.model !== model && one.model !== UNKNOWN);
    const shared = new Set(others.map(({ group }) => group));
    const counted = own.filter(({ group }) => group !== null && (others.length === 0 || shared.has(group)));
    const errors = counted.filter(({ failed }) => failed).length;
    const rate = counted.length === 0 ? null : errors / counted.length;
    const recent = own.some(({ run }) => Date.parse(run.at) >= after);
    return { agent, model, runs: counted.length, errors, rate, recent };
  });
}

function judge({ agent, model, runs, errors, rate }: Totals, totals: readonly Totals[]): ModelRate {
  const row = { agent, model, runs, errors, rate };
  const others = totals.filter(({ model }) => model !== row.model && model !== UNKNOWN);
  const enough = others.flatMap((other) =>
    other.runs >= ENOUGH_RUNS && other.rate !== null ? [{ model: other.model, rate: other.rate, recent: other.recent }] : [],
  );
  const none = { ...row, faulty: false, replacement: null };
  if (others.length === 0) return { ...none, why: "one model only" };
  if (enough.length === 0) return { ...none, why: "no other model has enough runs" };
  if (rate === null || runs < ENOUGH_RUNS || rate - median(enough.map((other) => other.rate)) < MARGIN - ROUNDING) return { ...none, why: null };
  // The sort is stable and the models are in the order of their names, which settles ties.
  const best = enough.filter((other) => other.recent && other.rate < rate).sort((a, b) => a.rate - b.rate)[0];
  const why = best === undefined ? `no other model ran in the last ${String(RECENT_DAYS)} days` : null;
  return { ...row, faulty: true, replacement: best?.model ?? null, why };
}

/** The error rate of each model of each agent, sorted by agent then model. */
export function modelRates(input: Input): ModelRate[] {
  const seen = seenRuns(input);
  const agents = [...new Set(seen.map(({ run }) => run.agent))].sort();
  return agents.flatMap((agent) => {
    const totals = totalsOf(agent, seen.filter(({ run }) => run.agent === agent), input.now);
    return totals.map((row) => judge(row, totals));
  });
}

export function ratesText(rates: readonly ModelRate[]): string {
  return rates
    .map(({ agent, model, runs, errors, rate, faulty, replacement, why }) => {
      const verdict = faulty ? ` faulty, replacement ${replacement ?? "none"}` : "";
      const reason = why === null ? "" : ` (${why})`;
      return printable(`${agent} ${model}: runs ${String(runs)}, errors ${String(errors)}, rate ${String(rate ?? "unknown")}${verdict}${reason}`);
    })
    .join("\n");
}
