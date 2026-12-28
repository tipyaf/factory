import type { RunRecord } from "@factory/kernel/src/measure/record.ts";
import { describe, expect, it } from "vitest";
import { alertsOf } from "../../../src/rules/alerts.ts";
import type { RequestFacts } from "../../../src/rules/groups.ts";
import type { LedgerEntry } from "../../../src/rules/ledger.ts";
import { modelRates } from "../../../src/rules/model-errors.ts";
import { runRecord } from "../../support/read-records.ts";

const NOW = "2026-12-21T10:20:00.000Z";
const STORY = "REQ-010/S-1";
const ONE_MODEL = "one model only";
const TOO_FEW = "no other model has enough runs";
const NOT_LATELY = "no other model ran in the last 30 days";

const FACTS: readonly RequestFacts[] = ["alpha", "beta"].map((project) => ({
  project,
  request: "REQ-010",
  type: "feature",
  components: ["kernel"],
  stacks: { kernel: "node-ts" },
  stories: [{ id: "S-1", component: "kernel", files: 2, criteria: 3 }],
}));

/** A row of `modelRates`. */
interface ModelRow {
  readonly agent: string;
  readonly model: string;
  readonly runs: number;
  readonly errors: number;
  readonly rate: number | null;
  readonly faulty: boolean;
  readonly replacement: string | null;
  readonly why: string | null;
}

/** The runs of one agent and model; the first `errors` of them own an entry. */
interface Batch {
  readonly model: string | null;
  readonly errors?: number;
  readonly runs?: number;
  readonly agent?: string;
  readonly step?: string;
  readonly daysAgo?: number;
}

function daysBefore(days: number): string {
  return new Date(Date.parse(NOW) - days * 24 * 60 * 60 * 1000).toISOString();
}

function developerRun(run_id: string, requested_model: string | null, fields: Partial<RunRecord> = {}): RunRecord {
  return runRecord(STORY, 1, { run_id, requested_model, ...fields });
}

/** An entry owned by this run; it is open and its source is `gate` unless said. */
function entryOf(run: RunRecord, fields: Partial<LedgerEntry> = {}): LedgerEntry {
  const { run_id, agent, requested_model, target, at } = run;
  const owner = { agent, model: requested_model ?? "unknown", run: run_id };
  const source = fields.source ?? "gate";
  return { id: `E-${run_id}-${source}`, project: "alpha", target, source, code: "fail", at, owner, state: "open", evidence: null, ...fields };
}

function rates(runs: readonly RunRecord[], entries: readonly LedgerEntry[], beta: readonly RunRecord[] = []): readonly ModelRow[] {
  const projects = [{ project: "alpha", runs }, { project: "beta", runs: beta }];
  const rows: readonly ModelRow[] = modelRates({ runs: projects, facts: FACTS, entries, now: NOW });
  return rows;
}

function ratesOf(batches: readonly Batch[]): readonly ModelRow[] {
  const made = batches.map(({ model, errors = 0, runs = 20, agent = "developer", step = "green", daysAgo = 1 }) => {
    const at = daysBefore(daysAgo);
    const records = Array.from({ length: runs }, (_, index) => developerRun(`run-${agent}-${model ?? "none"}-${step}-${String(index)}`, model, { agent, step, at }));
    return { records, entries: records.slice(0, errors).map((run) => entryOf(run)) };
  });
  return rates(made.flatMap(({ records }) => records), made.flatMap(({ entries }) => entries));
}

describe("REQ-072/S-6 modelRates", () => {
  it("REQ-072/S-6/AC-1 counts the runs of the shared comparable group, and a run with several entries once", () => {
    const [a, b] = ["model-a", "model-b"];
    const twice = developerRun("run-twice", a);
    const alerted = developerRun("run-alerted", a);
    const withdrawn = developerRun("run-withdrawn", a);
    const refused = developerRun("run-refused", a, { status: "error", reason: { code: "usage_limit_reached", message: "a message" } });
    const [closed, advisory] = [developerRun("run-closed", b), developerRun("run-advisory", b)];
    const alone = ["run-alone-1", "run-alone-2"].map((id) => developerRun(id, a, { step: "red" }));
    // Both models have a run there, but the target has no spec file.
    const apart = [developerRun("run-apart-a", a, { target: "factory" }), developerRun("run-apart-b", b, { target: "factory" })];
    const clean = [developerRun("run-clean-a", a), developerRun("run-clean-b1", b), developerRun("run-clean-b2", b)];
    const entries = [
      entryOf(twice),
      entryOf(twice, { source: "finding" }),
      entryOf(alerted, { source: "alert" }),
      entryOf(withdrawn, { source: "finding", state: "superseded" }),
      entryOf(closed, { state: "closed" }),
      entryOf(advisory, { source: "finding", state: "advisory" }),
      ...[refused, ...alone, ...apart].map((run) => entryOf(run, { source: "run" })),
    ];
    const none = { faulty: false, replacement: null, why: TOO_FEW };
    expect(rates([...clean, twice, alerted, withdrawn, refused, closed, advisory, ...alone, ...apart], entries)).toEqual([
      { agent: "developer", model: a, runs: 4, errors: 1, rate: 0.25, ...none },
      { agent: "developer", model: b, runs: 4, errors: 2, rate: 0.5, ...none },
    ]);
  });

  it("REQ-072/S-6/AC-1 an entry counts for its run in its project only, and a run with no model is listed but is not another model", () => {
    const runs = [developerRun("run-1", "model-a"), developerRun("run-2", "model-a", { step: "red" }), developerRun("run-3", null)];
    const ownerless = entryOf(developerRun("run-1", "model-a"), { source: "defect", owner: { agent: "developer", model: "model-a", run: null } });
    const found = rates(runs, [entryOf(developerRun("run-2", "model-a")), ownerless], [developerRun("run-2", "model-a")]);
    expect(found.map(({ model }) => model)).toEqual(["model-a", "unknown"]);
    // Both groups of the one named model count: two runs of `alpha` and one of `beta`.
    expect(found[0]).toMatchObject({ runs: 3, errors: 1, rate: 1 / 3, why: ONE_MODEL });
  });

  it("REQ-072/S-6/AC-2 only a model far above the others of its agent, with enough runs on both sides, is faulty", () => {
    const found = ratesOf([
      { agent: "agent-7", model: "model-b", errors: 2, step: "red" },
      { agent: "agent-7", model: "model-a", errors: 12 },
      { agent: "agent-6", model: "model-a", errors: 12 },
      { agent: "agent-5", model: "model-a", errors: 12 },
      { agent: "agent-5", model: "model-b", errors: 1, runs: 4 },
      { agent: "agent-4", model: "model-a", errors: 4 },
      { agent: "agent-4", model: "model-b", errors: 1 },
      { agent: "agent-3", model: "model-a", errors: 19 },
      { agent: "agent-3", model: "model-b", errors: 11 },
      { agent: "agent-2", model: "model-a", errors: 4, runs: 9 },
      { agent: "agent-2", model: "model-b", errors: 2 },
      { agent: "agent-1", model: "model-c", errors: 1 },
      { agent: "agent-1", model: "model-b", errors: 2 },
      { agent: "agent-1", model: "model-a", errors: 8 },
    ]);
    const names = found.map(({ agent, model }) => `${agent} ${model}`);
    expect(names).toHaveLength(14);
    expect(names).toEqual([...names].sort());
    expect(found.filter(({ faulty }) => faulty)).toEqual([
      { agent: "agent-1", model: "model-a", runs: 20, errors: 8, rate: 0.4, faulty: true, replacement: "model-c", why: null },
      { agent: "agent-3", model: "model-a", runs: 20, errors: 19, rate: 0.95, faulty: true, replacement: "model-b", why: null },
    ]);
    expect(found.filter(({ faulty, replacement }) => !faulty && replacement !== null)).toEqual([]);

    const rowOf = (name: string) => found[names.indexOf(name)];
    expect(rowOf("agent-5 model-a")).toMatchObject({ rate: 0.6, why: TOO_FEW });
    expect(rowOf("agent-6 model-a")).toMatchObject({ runs: 20, errors: 12, rate: 0.6, why: ONE_MODEL });
    for (const model of ["model-a", "model-b"]) expect(rowOf(`agent-7 ${model}`)).toMatchObject({ runs: 0, errors: 0, rate: null });
  });

  it("REQ-072/S-6/AC-2 a rate exactly 20 points above, over exactly ten runs, is faulty, and equal rates are proposed by name", () => {
    // 0.3 - 0.1 is a little less than 0.2 in floating point.
    const edge = ratesOf([
      { model: "model-c", errors: 1, runs: 10 },
      { model: "model-b", errors: 1, runs: 10 },
      { model: "model-a", errors: 3, runs: 10 },
    ]);
    expect(edge.map(({ faulty, replacement }) => [faulty, replacement])).toEqual([[true, "model-b"], [false, null], [false, null]]);
  });

  it("REQ-072/S-6/AC-2 the model unknown is neither in the median nor proposed", () => {
    // With `unknown` at 0 the median would be 0.15, and `model-a` would be faulty.
    const near = ratesOf([{ model: "model-a", errors: 8 }, { model: "model-b", errors: 6 }, { model: null }]);
    expect(near.find(({ model }) => model === "model-a")).toMatchObject({ faulty: false, replacement: null });
    const far = ratesOf([{ model: "model-a", errors: 12 }, { model: "model-b", errors: 4 }, { model: null }]);
    expect(far.find(({ model }) => model === "model-a")).toMatchObject({ faulty: true, replacement: "model-b" });
  });

  it("REQ-072/S-6/AC-3 the lowest rate is not proposed when its last run is 40 days old, and nothing is when all are", () => {
    const faultyWith = (daysAgo: number) =>
      ratesOf([
        { model: "model-a", errors: 12 },
        { model: "model-b", errors: 2, daysAgo },
        { model: "model-c", errors: 1, daysAgo: 40 },
      ]).filter(({ faulty }) => faulty);
    const row = { agent: "developer", model: "model-a", runs: 20, errors: 12, rate: 0.6, faulty: true };
    expect(faultyWith(29)).toEqual([{ ...row, replacement: "model-b", why: null }]);
    expect(faultyWith(40)).toEqual([{ ...row, replacement: null, why: NOT_LATELY }]);
  });

  it("REQ-072/S-6/AC-3 a model that ran lately with a higher rate is not proposed", () => {
    const found = ratesOf([
      { model: "model-a", errors: 10 },
      { model: "model-b", errors: 1, daysAgo: 40 },
      { model: "model-c", errors: 1, daysAgo: 40 },
      { model: "model-d", errors: 18 },
    ]);
    expect(found[0]).toMatchObject({ model: "model-a", faulty: true, replacement: null });
  });

  it("REQ-072/S-6/AC-4 a faulty model is an active immediate cause, whose proposal needs a replacement, and is not in the digest", () => {
    const causesWith = (daysAgo: number, digest: { readonly since: string | null } | null) => {
      const models = ratesOf([{ model: "model-a", errors: 12 }, { model: "model-b", errors: 2, daysAgo }]).filter(({ faulty }) => faulty);
      return alertsOf({ runs: [], facts: [], imports: [], limits: [], models, now: NOW, digest }).causes;
    };
    const figures = { agent: "developer", model: "model-a", runs: 20, errors: 12, rate: 0.6 };
    const cause = { cause: "model-errors", level: "immediate", state: "active", ...figures };
    const proposal = { code: "other-model", effect: "model model-b has a lower error rate for this agent" };
    expect(causesWith(1, null)).toEqual([{ ...cause, replacement: "model-b", proposals: [proposal] }]);
    expect(causesWith(40, null)).toEqual([{ ...cause, replacement: null, proposals: [] }]);
    expect(causesWith(1, { since: null })).toEqual([]);
  });
});
