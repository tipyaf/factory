import type { RunRecord } from "@factory/kernel/src/measure/record.ts";
import { describe, expect, it } from "vitest";
import { alertsOf } from "../../../src/rules/alerts.ts";
import type { RequestFacts } from "../../../src/rules/groups.ts";
import type { ProjectLimits } from "../../../src/rules/usage.ts";
import { type AlertCause, clearedBy, series, times } from "../../support/alert-runs.ts";
import { at } from "../../support/read-records.ts";

const NOW = "2026-12-21T10:20:00.000Z";
const LATER = "2026-12-22T00:00:00.000Z";
const TWELVE = times(12, 1);
const SPLIT_WORK = { code: "split-work", effect: "a smaller story, so fewer turns and tokens per run" };
const LOWER_EFFORT = { code: "lower-effort", effect: "fewer output tokens per turn, so a lower cost per run" };

const FACTS: RequestFacts = {
  project: "alpha",
  request: "REQ-010",
  type: "feature",
  components: ["kernel"],
  stacks: { kernel: "node-ts" },
  stories: [{ id: "S-1", component: "kernel", files: 2, criteria: 3 }],
};

interface ImportRow {
  readonly id: number;
  readonly at: string;
  readonly result: "done" | "failed";
  readonly code: string | null;
}

/** Null without `--digest`; `since` is null without `--since`. */
type Digest = { readonly since: string | null } | null;

interface Given {
  readonly imports?: readonly ImportRow[];
  readonly limits?: readonly ProjectLimits[];
  readonly digest?: Digest;
}

function judge(runs: readonly RunRecord[], { imports = [], limits = [], digest = null }: Given = {}) {
  const judged: { readonly causes: readonly AlertCause[]; readonly not_compared: number } = alertsOf({
    runs: [{ project: "alpha", runs }],
    facts: [FACTS],
    imports,
    limits,
    models: [],
    now: NOW,
    digest,
  });
  return judged;
}

function causesOf(runs: readonly RunRecord[]): readonly AlertCause[] {
  return judge(runs).causes;
}

function idsOf(runs: readonly RunRecord[]): string[] {
  return runs.map((run) => run.run_id);
}

function levels(causes: readonly AlertCause[]): string[] {
  return causes.map(({ level, state }) => `${level} ${state}`).sort();
}

function measuresOf(cause: AlertCause | undefined) {
  return [...(cause?.measures ?? [])].sort((a, b) => a.metric.localeCompare(b.metric));
}

function proposalsOf(cause: AlertCause | undefined) {
  return [...(cause?.proposals ?? [])].sort((a, b) => a.code.localeCompare(b.code));
}

describe("REQ-072/S-4 alertsOf", () => {
  it("REQ-072/S-4/AC-1 one group gives one immediate cause with the figures of each measure", () => {
    const runs = series([...TWELVE, 1.6, 4, 1.6]).map((run, index) => (index === 13 ? { ...run, duration_ms: 400 } : run));
    const { causes, not_compared } = judge(runs);
    expect(not_compared).toBe(0);
    expect(causes).toHaveLength(1);
    const [cause] = causes;
    const group = { project: "alpha", type: "feature", step: "green", agent: "developer", stack: "node-ts", size: "S" };
    const run = runs[13]?.run_id;
    expect(cause).toMatchObject({ cause: "runs", level: "immediate", state: "active", ...group, first: at(14), last: at(14), run });
    expect(clearedBy(cause)).toEqual([]);
    const measures = measuresOf(cause);
    expect(measures).toHaveLength(2);
    const same = { count: 1, run, model: "claude-opus-5-6", mixed_models: false };
    expect(measures[0]).toMatchObject({ metric: "cost_computed", ...same, value: 4, median: 1, threshold: 3 });
    expect(measures[1]).toMatchObject({ metric: "duration_ms", ...same, value: 400, median: 100, threshold: 300 });
  });

  it("REQ-072/S-4/AC-1 a group with nine earlier runs and one that is not comparable give no cause, and the latter is counted", () => {
    const short = series([...times(9, 1), 4], { step: "red" });
    const unknown = series([...TWELVE, 4], { from: 20, target: "factory" });
    expect(judge([...short, ...unknown])).toMatchObject({ causes: [], not_compared: unknown.length });
  });

  it("REQ-072/S-4/AC-2 a drift is a digest cause at its third high run, and three low runs clear it", () => {
    const runs = series([...TWELVE, 1.6, 1, 1.6, 1.6, 1, 1, 1]);
    expect(causesOf(runs.slice(0, 15))).toEqual([]);

    const active = causesOf(runs.slice(0, 16));
    expect(levels(active)).toEqual(["digest active"]);
    expect(active[0]).toMatchObject({ first: at(13), last: at(16), run: runs[15]?.run_id });
    expect(measuresOf(active[0])).toHaveLength(1);
    expect(measuresOf(active[0])[0]).toMatchObject({ metric: "cost_computed", count: 3, value: 1.6, median: 1, threshold: 1.5 });
    expect(clearedBy(active[0])).toEqual([]);

    expect(levels(causesOf(runs.slice(0, 18)))).toEqual(["digest active"]);
    const cleared = causesOf(runs);
    expect(levels(cleared)).toEqual(["digest cleared"]);
    expect(clearedBy(cleared[0])).toEqual(idsOf(runs.slice(-3)));
  });

  it("REQ-072/S-4/AC-2 only successful runs after the last high one clear an immediate cause", () => {
    const runs = series([...TWELVE, 4, 1, 1, 1]);
    const cleared = causesOf(runs);
    expect(levels(cleared)).toEqual(["immediate cleared"]);
    expect(clearedBy(cleared[0])).toEqual(idsOf(runs.slice(-3)));

    const failed = [...series(TWELVE), ...series([4], { from: 13, status: "error" })];
    const oneFailedAfter = [...runs.slice(0, 15), ...series([1], { from: 16, status: "error" })];
    for (const active of [causesOf(failed), causesOf(oneFailedAfter)]) {
      expect(levels(active)).toEqual(["immediate active"]);
      expect(clearedBy(active[0])).toEqual([]);
    }
  });

  it("REQ-072/S-4/AC-2 the digest reads the last ten runs that have the measure, also after its immediate cause is cleared", () => {
    const wide = [...TWELVE, 1.6, 1.6, ...times(8, 1), 1.6];
    expect(causesOf(series(wide))).toEqual([]);
    // One of these eleven runs has no cost, so the first high one is among the last ten that have it.
    const unknownCost = causesOf(series(wide.map((cost, index) => (index === 16 ? null : cost))));
    expect(levels(unknownCost)).toEqual(["digest active"]);
    expect(measuresOf(unknownCost[0])[0]?.count).toBe(3);

    expect(levels(causesOf(series([...TWELVE, 4, 1, 1, 1, 1.6, 1.6])))).toEqual(["digest active", "immediate cleared"]);
  });

  it("REQ-072/S-4/AC-3 a run is compared with the earlier runs of its own model when there are ten", () => {
    const [a, b] = [{ requested_model: "model-a" }, { requested_model: "model-b" }];
    expect(causesOf([...series(times(10, 4), b), ...series(TWELVE, { from: 11, ...a }), ...series([4.5], { from: 23, ...b })])).toEqual([]);
  });

  it("REQ-072/S-4/AC-3 a run of a model with fewer than ten earlier runs is compared with the whole group, which is said", () => {
    const causes = causesOf([...series(times(10, 1), { requested_model: "model-a" }), ...series([4], { from: 11, requested_model: "model-c" })]);
    expect(levels(causes)).toEqual(["immediate active"]);
    expect(measuresOf(causes[0])).toHaveLength(1);
    expect(measuresOf(causes[0])[0]).toMatchObject({ metric: "cost_computed", model: "model-c", value: 4, mixed_models: true });
  });

  it("REQ-072/S-4/AC-4 a run high on every measure gives one cause with its finding and each proposal once", () => {
    const context = (peak: number) => ({ window: null, turns: 3, peak, peak_turn: null, drops: 0, compact_events: 0, series: [], series_step: 1 });
    const high = series([4], { from: 13, duration_ms: 400, turns: 12, context: context(4000) });
    const causes = causesOf([...series(TWELVE, { context: context(1000) }), ...high]);
    expect(levels(causes)).toEqual(["immediate active"]);
    const [cause] = causes;
    expect(measuresOf(cause).map(({ metric, value, threshold }) => [metric, value, threshold])).toEqual([
      ["context_peak", 4000, 3000],
      ["cost_computed", 4, 3],
      ["duration_ms", 400, 300],
      ["turns", 12, 9],
    ]);
    expect(cause?.finding).toContain("developer");
    expect(cause?.finding).toContain("green");
    expect(proposalsOf(cause)).toEqual([
      { code: "faster-checks", effect: "less time waiting for commands" },
      LOWER_EFFORT,
      { code: "sharper-briefing", effect: "fewer turns spent searching" },
      { code: "smaller-briefing", effect: "less context at every turn" },
      SPLIT_WORK,
    ]);
  });

  it("REQ-072/S-4/AC-4 a cause proposes nothing for a measure that did not raise it", () => {
    expect(proposalsOf(causesOf(series([...TWELVE, 4]))[0])).toEqual([LOWER_EFFORT, SPLIT_WORK]);
  });

  it("REQ-072/S-4/AC-5 a secret stays active until a later successful import, and each near window is a cause", () => {
    const secret = (id: number): ImportRow => ({ id, at: at(id), result: "failed", code: "RECORD_SECRET" });
    const done = (id: number): ImportRow => ({ id, at: at(id), result: "done", code: null });
    const found = (...imports: readonly ImportRow[]) => {
      const { causes } = judge([], { imports });
      expect(causes).toHaveLength(1);
      return causes[0];
    };
    const once = { cause: "secret-found", level: "immediate", first: at(2), last: at(2), count: 1 };
    const active = found(secret(2));
    expect(active).toMatchObject({ ...once, state: "active" });
    expect(clearedBy(active)).toEqual([]);
    // Neither an earlier success nor a later failure clears it.
    const malformed: ImportRow = { id: 3, at: at(3), result: "failed", code: "RECORD_MALFORMED" };
    expect(found(done(1), secret(2), malformed)).toMatchObject({ ...once, state: "active" });
    const cleared = found(secret(2), malformed, done(4));
    expect(cleared).toMatchObject({ ...once, state: "cleared" });
    expect(clearedBy(cleared)).toEqual(["4"]);
    expect(found(secret(2), done(4), secret(5))).toMatchObject({ ...once, state: "active", last: at(5), count: 2 });

    const near = { window: "five_hour", utilization: 0.95, resets_at: LATER };
    const windows = [{ ...near, at: at(1), state: "near" as const }, { window: "seven_day", utilization: 0.5, resets_at: LATER, at: at(1), state: "below" as const }];
    const { causes } = judge([], { limits: [{ project: "alpha", known: true, state: "near", windows }] });
    expect(causes).toEqual([{ cause: "usage-near", level: "immediate", state: "active", project: "alpha", ...near }]);
  });

  it("REQ-072/S-4/AC-5 the digest holds the fresh active digest causes and the fresh immediate causes of runs only", () => {
    const drift = [...TWELVE, 1.6, 1.6, 1.6];
    const runs = [
      ...series(drift, { step: "old", serial: 1 }),
      ...series(drift, { step: "fresh", serial: 2, from: 10 }),
      ...series([...TWELVE, 4, 1, 1, 1], { step: "cleared-immediate", serial: 3, from: 20 }),
      ...series([...drift, 1, 1, 1], { step: "cleared-digest", serial: 4, from: 20 }),
    ];
    const imports: ImportRow[] = [{ id: 1, at: at(40), result: "failed", code: "RECORD_SECRET" }];
    const stepsOf = (digest: Digest) => judge(runs, { imports, digest }).causes.map(({ step, level, state }) => `${step ?? "none"} ${level} ${state}`).sort();

    expect(stepsOf(null)).toEqual(["cleared-digest digest cleared", "cleared-immediate immediate cleared", "fresh digest active", "none immediate active", "old digest active"]);
    // By default the digest starts 24 hours before now, at minute 20: the last high run of `old` is at minute 15.
    expect(stepsOf({ since: null })).toEqual(["cleared-immediate immediate cleared", "fresh digest active"]);
    // The last high run of `fresh` is at minute 24, which is not after it.
    expect(stepsOf({ since: at(24) })).toEqual(["cleared-immediate immediate cleared"]);
    expect(stepsOf({ since: at(1) })).toEqual(["cleared-immediate immediate cleared", "fresh digest active", "old digest active"]);
  });
});
