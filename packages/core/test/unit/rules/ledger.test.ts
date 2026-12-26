import type { RunRecord } from "@factory/kernel/src/measure/record.ts";
import { describe, expect, it } from "vitest";
import { alertsOf, type Cause, type ImportRow } from "../../../src/rules/alerts.ts";
import type { RequestFacts } from "../../../src/rules/groups.ts";
import { ledgerOf } from "../../../src/rules/ledger.ts";
import { series, times } from "../../support/alert-runs.ts";
import {
  COMMIT,
  correctionRecord,
  entryId,
  finding,
  type LedgerEntry,
  type LedgerRecords,
  ledgerRows,
  overrideRecord,
  recordedProblem,
  shortHash,
} from "../../support/ledger-records.ts";
import { at, gateRecord, runRecord, type StateRecord, stepRecord } from "../../support/read-records.ts";

const STORY = "REQ-010/S-1";
const OTHER = "REQ-010/S-2";
const TWELVE = times(12, 1);
const NOBODY = { agent: "unknown", model: "unknown", run: null };

const FACTS: RequestFacts = {
  project: "alpha",
  request: "REQ-010",
  type: "feature",
  components: ["kernel"],
  stacks: { kernel: "node-ts" },
  stories: [1, 2].map((id) => ({ id: `S-${String(id)}`, component: "kernel", files: 2, criteria: 3 })),
};

interface Given extends LedgerRecords {
  /** The records of a second project. */
  readonly beta?: LedgerRecords;
  readonly causes?: readonly Cause[];
  /** The stories that have no story file in any checkout, in the requests whose facts are read. */
  readonly dropped?: readonly string[];
}

function ledger({ beta = {}, causes = [], dropped = [], ...alpha }: Given): readonly LedgerEntry[] {
  const facts = [{ project: "alpha", request: "REQ-010", dropped }];
  const entries: readonly LedgerEntry[] = ledgerOf({ ...ledgerRows({ alpha, beta }), causes, facts });
  return entries;
}

/** The entry of this id, which must be there once. */
function entryOf(entries: readonly LedgerEntry[], id: string): LedgerEntry | undefined {
  const found = entries.filter((entry) => entry.id === id);
  expect(found, id).toHaveLength(1);
  return found[0];
}

function statesOf(entries: readonly LedgerEntry[], ids: readonly string[]): (string | undefined)[] {
  return ids.map((id) => entryOf(entries, id)?.state);
}

function idsOf(entries: readonly LedgerEntry[]): string[] {
  return entries.map(({ id }) => id).sort();
}

function byId(entries: readonly LedgerEntry[]): LedgerEntry[] {
  return [...entries].sort((a, b) => a.id.localeCompare(b.id));
}

function causesOf(runs: readonly RunRecord[], imports: readonly ImportRow[] = []): readonly Cause[] {
  const near = { window: "five_hour", utilization: 0.95, resets_at: null, at: at(1), state: "near" as const };
  const limits = [{ project: "alpha", known: true, state: "near" as const, windows: [near] }];
  return alertsOf({ runs: [{ project: "alpha", runs }], facts: [FACTS], imports, limits, models: [], now: at(59), digest: null }).causes;
}

describe("REQ-072/S-5 ledgerOf", () => {
  it("REQ-072/S-5/AC-1 each source gives its entry with its code and owner, whatever the order of the records", () => {
    const refused = runRecord(STORY, 1, { agent: "test-author", step: "red", requested_model: "model-t", status: "error", reason: { code: "engine_failed", message: "a message" } });
    const cut = runRecord(STORY, 4, { agent: "planner", step: "breakdown", requested_model: null, status: "incomplete" });
    const latest = runRecord(STORY, 3, { requested_model: "model-b" });
    const developers = [
      runRecord(STORY, 2, { requested_model: "model-a" }),
      latest,
      runRecord(OTHER, 5, { requested_model: "model-other-target" }),
      runRecord(STORY, 20, { requested_model: "model-too-late" }),
    ];
    const slow = series([...TWELVE, 4], { from: 30, target: OTHER, step: "review", agent: "reviewer", requested_model: "model-r" });
    const build = gateRecord(STORY, 6, { result: "fail", problems: [recordedProblem("TEST_FAILED"), recordedProblem("SECOND")] });
    const acceptance = gateRecord(STORY, 7, { stage: "acceptance", result: "fail" });
    const stuck = stepRecord(STORY, 8, "defect", { kind: "stuck", problems: [recordedProblem("GREEN_CHECK_FAILED")] });
    const conflict = stepRecord(STORY, 9, "defect", { kind: "conflict" });
    const review = stepRecord(STORY, 10, "review", { findings: [finding("fix"), finding("advisory")] });
    const correction = correctionRecord(STORY, 11, { cause: "test" });
    const runs = [refused, cut, ...developers, ...slow];
    const given = { runs, gates: [build, acceptance], steps: [stuck, conflict, review], corrections: [correction], causes: causesOf(slow) };
    const entries = ledger(given);

    const developer = { agent: "developer", model: "model-b", run: latest.run_id };
    const author = { agent: "test-author", model: "model-t", run: refused.run_id };
    const open = { project: "alpha", target: STORY, state: "open", evidence: null };
    const expected = [
      { ...open, id: entryId(refused), source: "run", code: "engine_failed", at: at(1), owner: author },
      { ...open, id: entryId(cut), source: "run", code: "incomplete", at: at(4), owner: { agent: "planner", model: "unknown", run: cut.run_id } },
      { ...open, id: entryId(build), source: "gate", code: "TEST_FAILED", at: at(6), owner: developer },
      { ...open, id: entryId(acceptance), source: "gate", code: "fail", at: at(7), owner: NOBODY },
      { ...open, id: entryId(stuck), source: "defect", code: "GREEN_CHECK_FAILED", at: at(8), owner: developer },
      { ...open, id: entryId(conflict), source: "defect", code: "conflict", at: at(9), owner: NOBODY },
      { ...open, id: entryId(review, 1), source: "finding", code: "fix", at: at(10), owner: developer },
      { ...open, id: entryId(review, 2), source: "finding", code: "advisory", at: at(10), owner: developer, state: "advisory" },
      { ...open, id: entryId(correction), source: "correction", code: "test", at: at(11), owner: author },
    ];
    expect(byId(entries.filter(({ source }) => source !== "alert"))).toEqual(byId(expected));

    const alerts = entries.filter(({ source }) => source === "alert");
    expect(alerts).toHaveLength(1);
    const owner = { agent: "reviewer", model: "model-r", run: slow.at(-1)?.run_id };
    expect(alerts[0]).toMatchObject({ project: "alpha", target: OTHER, code: "runs", at: at(42), owner, state: "open", evidence: null });
    expect(alerts[0]?.id).toMatch(/^E-[0-9a-f]{12}$/);

    const reversed = { ...given, runs: runs.toReversed(), gates: given.gates.toReversed(), steps: given.steps.toReversed() };
    expect(byId(ledger(reversed))).toEqual(byId(entries));
  });

  it("REQ-072/S-5/AC-1 the owner follows the stage, the kind or the cause, and the spec writer may have run on the request", () => {
    const agents = [["spec-writer", "REQ-010"], ["architect", "REQ-010"], ["planner", "REQ-010"], ["designer", "REQ-010"], ["developer", STORY], ["test-author", STORY], ["reviewer", STORY]] as const;
    const runs = agents.map(([agent, target], index) => runRecord(target, index + 1, { agent, requested_model: `model-of-${agent}` }));
    const stages = [["build", STORY, "developer"], ["specs", STORY, "spec-writer"], ["specs", "REQ-010", "spec-writer"], ["architecture", "REQ-010", "architect"], ["breakdown", "REQ-010", "planner"], ["design", "REQ-010", "designer"]] as const;
    const kinds = [
      ["red_failed", "test-author"],
      ["review_red_failed", "test-author"],
      ["ruling_failed", "test-author"],
      ["stuck", "developer"],
      ["test_tampering", "developer"],
      ["dispute_limit", "developer"],
      ["review_failed", "reviewer"],
      ["infrastructure", "unknown"],
    ] as const;
    const causes = [["test", "test-author"], ["spec", "spec-writer"], ["code", "developer"], ["kernel", "unknown"], ["environment", "unknown"]] as const;
    const gates = stages.map(([stage, target, agent], index) => ({ agent, record: gateRecord(target, 10 + index, { stage, result: "fail" }) }));
    const steps = kinds.map(([kind, agent], index) => ({ agent, record: stepRecord(STORY, 20 + index, "defect", { kind }) }));
    const corrections = causes.map(([cause, agent], index) => ({ agent, record: correctionRecord(STORY, 30 + index, { cause }) }));
    const recordsOf = (made: readonly { readonly record: StateRecord }[]) => made.map(({ record }) => record);
    const entries = ledger({ runs, gates: recordsOf(gates), steps: recordsOf(steps), corrections: recordsOf(corrections) });

    const made = [...gates, ...steps, ...corrections];
    expect(entries).toHaveLength(made.length);
    expect(made.map(({ record }) => entryOf(entries, entryId(record))?.owner.agent)).toEqual(made.map(({ agent }) => agent));
    for (const { agent, record } of gates) {
      const run = runs.find((one) => one.agent === agent)?.run_id;
      expect(entryOf(entries, entryId(record))?.owner).toEqual({ agent, model: `model-of-${agent}`, run });
    }
  });

  it("REQ-072/S-5/AC-1 a failed run without its measures and a failed gate without its problems still give their entries", () => {
    const measures = { tokens: undefined, cost_reported: undefined, cost_computed: undefined, duration_ms: undefined, turns: undefined };
    const run = { ...runRecord(STORY, 1, { requested_model: "model-a", status: "error" }), ...measures };
    const gate = gateRecord(STORY, 2, { result: "fail", problems: undefined });
    const entries = ledger({ runs: [run], gates: [gate] });

    const owner = { agent: "developer", model: "model-a", run: run.run_id };
    const open = { project: "alpha", target: STORY, owner, state: "open", evidence: null };
    const expected = [
      { ...open, id: entryId(run), source: "run", code: "error", at: at(1) },
      { ...open, id: entryId(gate), source: "gate", code: "fail", at: at(2) },
    ];
    expect(byId(entries)).toEqual(byId(expected));
  });

  it("REQ-072/S-5/AC-2 a retried defect is one overridden entry, and a real pass closes it", () => {
    const defect = stepRecord(STORY, 1, "defect", { kind: "stuck" });
    const override = overrideRecord(STORY, 2);
    const retried = gateRecord(STORY, 2, { result: "fail", overridden: true });
    const entries = ledger({ steps: [defect], overrides: [override], gates: [retried] });
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ id: entryId(defect), source: "defect", state: "overridden", evidence: { at: at(2), record: shortHash(override) } });

    const pass = gateRecord(STORY, 3);
    const passed = ledger({ steps: [defect], overrides: [override], gates: [retried, pass] });
    expect(passed).toHaveLength(1);
    expect(passed[0]).toMatchObject({ id: entryId(defect), state: "closed", evidence: { at: at(3), record: shortHash(pass) } });
  });

  it("REQ-072/S-5/AC-2 an override counts from the time of the defect on, for its stage and target, and an overridden pass closes nothing", () => {
    const defect = stepRecord(STORY, 5, "defect", { kind: "stuck" });
    const stateWith = (given: Given) => statesOf(ledger({ ...given, steps: [defect] }), [entryId(defect)])[0];
    expect(stateWith({ overrides: [overrideRecord(STORY, 5)] })).toBe("overridden");
    expect(stateWith({ overrides: [overrideRecord(STORY, 6)], gates: [gateRecord(STORY, 7, { overridden: true })] })).toBe("overridden");
    const misfits = [overrideRecord(STORY, 4), overrideRecord(OTHER, 6), overrideRecord(STORY, 6, { stage: "specs" })];
    expect(stateWith({ overrides: misfits, gates: [gateRecord(STORY, 4)], beta: { overrides: [overrideRecord(STORY, 6)], gates: [gateRecord(STORY, 7)] } })).toBe("open");
  });

  const failed = runRecord(STORY, 10, { status: "error" });
  const refusedSpecs = gateRecord(STORY, 11, { stage: "specs", result: "fail" });
  const reviewed = stepRecord(STORY, 12, "review", { findings: [finding("fix")] });
  const corrected = correctionRecord(STORY, 13);
  const FOUR = { runs: [failed], gates: [refusedSpecs], steps: [reviewed], corrections: [corrected] };
  const FOUR_IDS = [entryId(failed), entryId(refusedSpecs), entryId(reviewed, 1), entryId(corrected)];

  /** The four open entries with more records. */
  function withFour({ runs = [], gates = [], steps = [], corrections = [], ...rest }: Given): readonly LedgerEntry[] {
    return ledger({
      ...rest,
      runs: [...FOUR.runs, ...runs],
      gates: [...FOUR.gates, ...gates],
      steps: [...FOUR.steps, ...steps],
      corrections: [...FOUR.corrections, ...corrections],
    });
  }

  it("REQ-072/S-5/AC-3 records that do not fit leave every entry open", () => {
    const entries = withFour({
      runs: [runRecord(STORY, 9), runRecord(OTHER, 20), runRecord(STORY, 21, { step: "red" }), runRecord(STORY, 22, { status: "incomplete" })],
      gates: [
        gateRecord(STORY, 9),
        gateRecord(OTHER, 20),
        gateRecord(STORY, 21, { result: "fail" }),
        gateRecord(STORY, 22, { overridden: true }),
        gateRecord(STORY, 9, { stage: "specs" }),
        gateRecord(OTHER, 20, { stage: "specs" }),
        gateRecord(STORY, 21, { stage: "architecture" }),
        gateRecord(STORY, 22, { stage: "specs", result: "fail" }),
        gateRecord(STORY, 23, { stage: "specs", overridden: true }),
      ],
      overrides: [overrideRecord(STORY, 9, { stage: "specs" }), overrideRecord(STORY, 20, { stage: "architecture" })],
      steps: [stepRecord(STORY, 9, "review_fixed"), stepRecord(OTHER, 20, "review_fixed"), stepRecord(STORY, 21, "review_red")],
      corrections: [
        correctionRecord(STORY, 20, { commit: COMMIT, closes: "E-000000000000" }),
        correctionRecord(STORY, 21, { closes: entryId(reviewed, 1) }),
        correctionRecord(STORY, 22, { commit: COMMIT, closes: entryId(reviewed, 2) }),
      ],
      beta: { runs: [runRecord(STORY, 30)], gates: [gateRecord(STORY, 30), gateRecord(STORY, 30, { stage: "specs" })], steps: [stepRecord(STORY, 30, "review_fixed")] },
    });
    for (const id of FOUR_IDS) expect(entryOf(entries, id), id).toMatchObject({ state: "open", evidence: null });

    // A step name that is not a lower-case word is still a name of its own.
    const spaced = runRecord(STORY, 1, { step: "Fix round", status: "error" });
    const stateAfter = (step: string) => statesOf(ledger({ runs: [spaced, runRecord(STORY, 2, { step })] }), [entryId(spaced)])[0];
    expect(stateAfter("Write docs")).toBe("open");
    expect(stateAfter("Fix round")).toBe("closed");
  });

  it("REQ-072/S-5/AC-3 records that fit close each entry with their evidence, and a correction closes the named one alone", () => {
    const naming = correctionRecord(OTHER, 21, { commit: COMMIT, closes: entryId(refusedSpecs) });
    const alone = withFour({ corrections: [naming] });
    expect(idsOf(alone)).toEqual([...FOUR_IDS].sort());
    expect(statesOf(alone, FOUR_IDS)).toEqual(["open", "closed", "open", "open"]);

    const pass = gateRecord(STORY, 20);
    const fixed = stepRecord(STORY, 22, "review_fixed");
    const closing = correctionRecord(STORY, 23, { commit: COMMIT, closes: entryId(corrected) });
    const entries = withFour({ gates: [pass], steps: [fixed], corrections: [naming, closing] });
    expect(idsOf(entries)).toEqual([...FOUR_IDS].sort());
    const evidence = [
      { at: at(20), record: shortHash(pass) },
      { at: at(21), record: shortHash(naming), commit: COMMIT },
      { at: at(22), record: shortHash(fixed), commit: null },
      { at: at(23), record: shortHash(closing), commit: COMMIT },
    ];
    FOUR_IDS.forEach((id, index) => {
      const entry = entryOf(entries, id);
      expect(entry).toMatchObject({ state: "closed", evidence: evidence[index] });
      expect(entry?.evidence?.kind).toMatch(/\S/);
    });
  });

  it("REQ-072/S-5/AC-3 the other evidence: a run of the step, a pass or an override of the stage, a named finding and a correction with its commit", () => {
    const rerun = runRecord(STORY, 20);
    const override = overrideRecord(STORY, 21, { stage: "specs" });
    const naming = correctionRecord(STORY, 22, { commit: COMMIT, closes: entryId(reviewed, 1) });
    const complete = correctionRecord(STORY, 23, { commit: COMMIT });
    const given = { runs: [rerun], overrides: [override], corrections: [naming, complete] };
    const entries = withFour(given);
    expect(idsOf(entries)).toEqual([...FOUR_IDS, entryId(complete)].sort());
    expect(statesOf(entries, FOUR_IDS)).toEqual(["closed", "overridden", "closed", "open"]);
    expect(entryOf(entries, entryId(failed))?.evidence).toMatchObject({ at: at(20), record: shortHash(rerun), run: rerun.run_id, commit: null });
    expect(entryOf(entries, entryId(refusedSpecs))?.evidence).toMatchObject({ at: at(21), record: shortHash(override) });
    expect(entryOf(entries, entryId(complete))).toMatchObject({ state: "closed", evidence: { record: shortHash(complete), commit: COMMIT } });

    const pass = gateRecord(STORY, 24, { stage: "specs" });
    expect(entryOf(withFour({ ...given, gates: [pass] }), entryId(refusedSpecs))).toMatchObject({ state: "closed", evidence: { record: shortHash(pass) } });
  });

  it("REQ-072/S-5/AC-4 an immediate cause has one entry with one id, open until the runs or the import that clear it", () => {
    const runs = series([...TWELVE, 4, 4, 4, 1, 1, 1]);
    const alertsWith = (count: number, imports: readonly ImportRow[]) => {
      const part = runs.slice(0, count);
      return ledger({ runs: part, causes: causesOf(part, imports) });
    };
    const secret: ImportRow = { id: 7, at: at(40), result: "failed", code: "RECORD_SECRET" };
    const [first, active, cleared] = [
      alertsWith(13, [secret]),
      alertsWith(15, [secret]),
      alertsWith(18, [secret, { id: 9, at: at(41), result: "done", code: null }]),
    ];
    // Neither the near limit nor the digest cause of the same runs makes an entry.
    for (const entries of [first, active, cleared]) expect(entries.map(({ code }) => code).sort()).toEqual(["runs", "secret-found"]);
    expect(idsOf(active)).toEqual(idsOf(first));
    expect(idsOf(cleared)).toEqual(idsOf(first));

    const found = (entries: readonly LedgerEntry[], code: string) => entries.find((entry) => entry.code === code);
    const owner = { agent: "developer", model: "claude-opus-5-6", run: runs[14]?.run_id };
    expect(found(active, "runs")).toMatchObject({ source: "alert", project: "alpha", target: STORY, at: at(13), owner, state: "open", evidence: null });
    expect(found(active, "secret-found")).toMatchObject({ source: "alert", project: null, target: null, at: at(40), owner: NOBODY, state: "open", evidence: null });

    const nothing = { record: null, run: null, commit: null };
    expect(found(cleared, "runs")).toMatchObject({ state: "closed", at: at(13), evidence: { ...nothing, runs: runs.slice(-3).map((run) => run.run_id) } });
    expect(found(cleared, "secret-found")).toMatchObject({ state: "closed", evidence: nothing });
    expect(found(cleared, "secret-found")?.evidence?.runs?.map(String)).toEqual(["9"]);
  });

  it("REQ-072/S-5/AC-4 a withdrawn review supersedes its findings, unless it was fixed before, and an advisory one waits for an answer", () => {
    const review = stepRecord(STORY, 1, "review", { findings: [finding("advisory"), finding("fix")] });
    const ids = [entryId(review, 1), entryId(review, 2)];
    const fixed = stepRecord(STORY, 2, "review_fixed");
    const superseded = stepRecord(STORY, 3, "review_superseded", { source: "retry", reviewAt: at(1) });
    const withSteps = (...steps: readonly StateRecord[]) => ledger({ steps: [review, ...steps] });

    expect(statesOf(withSteps(), ids)).toEqual(["advisory", "open"]);
    expect(entryOf(withSteps(), entryId(review, 1))?.evidence).toBeNull();
    const withdrawn = withSteps(superseded);
    expect(withdrawn).toHaveLength(2);
    for (const id of ids) expect(entryOf(withdrawn, id)).toMatchObject({ state: "superseded", evidence: { at: at(3), record: shortHash(superseded) } });
    expect(statesOf(withSteps(fixed, superseded), ids)).toEqual(["advisory", "closed"]);

    const naming = correctionRecord(OTHER, 4, { commit: COMMIT, closes: entryId(review, 1) });
    expect(statesOf(ledger({ steps: [review], corrections: [naming] }), ids)).toEqual(["closed", "open"]);
  });

  it("REQ-072/S-5/AC-4 an unanswered entry of a story with no file is dropped, in its project only", () => {
    const gone = "REQ-010/S-9";
    const gate = gateRecord(gone, 1, { stage: "specs", result: "fail" });
    const review = stepRecord(gone, 2, "review", { findings: [finding("advisory")] });
    const defect = stepRecord(OTHER, 3, "defect", { kind: "stuck" });
    const answered = runRecord(gone, 4, { status: "error" });
    const elsewhere = gateRecord(gone, 6, { stage: "specs", result: "fail" });
    const entries = ledger({
      runs: [answered, runRecord(gone, 5)],
      gates: [gate],
      steps: [review, defect],
      beta: { gates: [elsewhere] },
      dropped: ["S-9"],
    });
    expect(statesOf(entries, [gate, defect, answered, elsewhere].map((record) => entryId(record)))).toEqual(["dropped", "open", "closed", "open"]);
    expect(entryOf(entries, entryId(review, 1))).toMatchObject({ state: "dropped", evidence: null });
    expect(entryOf(entries, entryId(gate))?.evidence).toBeNull();
  });
});
