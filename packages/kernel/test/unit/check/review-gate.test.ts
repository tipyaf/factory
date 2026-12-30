import { describe, expect, it } from "vitest";
import { changeKind, gateAnswer, measureOf } from "../../../src/check/review-gate.ts";
import { stateNow } from "../../../src/check/review-journal.ts";
import { gatePrint } from "../../../src/check/review-set.ts";
import { cleanReview, edited, HEAD, reviewEnvelope, reviewRecord, type Json } from "../../support/review-file.ts";
import { HIGH, JournalBuilder, MEDIUM } from "../../support/review-journal.ts";
import { DUE, goJournal, printOf, type Made } from "../../support/review-keep.ts";

const MODEL = "claude-sonnet-5-6";
const OTHER_MODEL = "claude-opus-5-5";
const [BEFORE, REVIEWED, NEXT, LATER] = ["1a", "2b", "3c", "4d"].map((part) => part.repeat(20)) as [string, string, string, string];

/** The version of now, always in the mode `one`. */
const NOW = { text_sha256: "0a".repeat(32), schema_sha256: "0b".repeat(32), model: MODEL, effort: "high" };
const OTHER_SHA = "0f".repeat(32);

/** Invented numbers: the threshold of the factory is the decision of a person. */
const GATE = { decision: "an invented threshold", min_found: 0.5, max_false: 2 };
const KIND = { model: MODEL, effort: "high", minutes: 45, session_usd: 5, total_usd: 100 };
const section = (gate?: Json): Json => ({ code: KIND, documents: KIND, ...(gate === undefined ? {} : { gate }) });
const SETTING = section(GATE);

function printIn(setting: Json): string {
  const read = gatePrint(setting);
  if ("why" in read || read.print === null) throw new Error("the setting has no print");
  return read.print;
}

type Spread = { readonly low: number; readonly high: number } | null;
type Read = readonly [share: Spread, worst: Spread];
const spread = (low: number, high = low): Spread => ({ low, high });

const AT: Read = [spread(0.5), spread(2)];
const REACHES: Read = [spread(1), spread(0)];
const UNDER: Read = [spread(0.49), spread(0)];
const NO_CASE: Read = [null, null];

const TALLY = { total: spread(0), by_class: {}, by_severity: { high: spread(0), medium: spread(0), low: spread(0) }, by_first_seen: null };
const counts = ([share, worst]: Read): Json => ({
  ...{ found: TALLY, missed: TALLY, false: TALLY, new: TALLY, share_found: share, false_a_case: worst },
  ...{ missed_displayed: spread(0), verdicts: { right: spread(0), wrong: spread(0), none: spread(0) }, cost_usd: 1 },
});
/** The counts of each version of a comparison. The planted cases are the opposite of the real ones, and nothing reads them. */
const versionsOf = (reads: readonly Read[]): Json[] => reads.map((read, version) => ({ version, real: counts(read), planted: counts(read === UNDER || read === NO_CASE ? REACHES : [spread(0), spread(9)]) }));

const version = (changes: Json = {}): Json => ({ text: "e6".repeat(20), ...NOW, mode: "one", ...changes });

/** A full comparison of two real cases and a planted one with the version of now, started on this day of December 2026. */
function comparison(day: number, changes: Json = {}): Json {
  return {
    ...{ format: 1, id: `202612${String(day)}T100000Z-abcd1234`, started_at: `2026-12-${String(day)}T10:00:00.000Z`, main: "b2".repeat(20) },
    ...{ gate_sha256: printIn(SETTING), set_commit: "d5".repeat(20), set_cases: ["one", "two"], cases: ["one", "two", "planted"], runs: 2, versions: [version()] },
    ...changes,
  };
}

/** What the gate knows of a comparison: the counts over all its cases and over those of the kind of the change. */
const measured = (item: Json, all: readonly Read[] = [AT], ofKind: readonly Read[] = all): Json => ({ comparison: item, all: versionsOf(all), of_kind: versionsOf(ofKind) });
/** One that is not finished, or that is outside the measure. */
const uncounted = (item: Json): Json => ({ comparison: item, all: null, of_kind: null });

const BY_RUN: Made = { envelope: { ...NOW, mode: "one" }, made: { made_by: "run", model: MODEL } };
const BY_HAND: Made = { envelope: { ...BY_RUN.envelope, model: null, effort: null, mode: null }, made: { made_by: "hand", model: null } };
const OTHER_ANSWERED: Made = { ...BY_RUN, made: { made_by: "run", model: OTHER_MODEL } };
const ranWith = (envelope: Json): Made => ({ ...BY_RUN, envelope: { ...BY_RUN.envelope, ...envelope } });

const found = (finding: Json): Json => ({ ...edited(cleanReview(), "files[1].result", "reported"), findings: [finding] });
const first = (head: string, review: Json, made: Made = BY_RUN): JournalBuilder => new JournalBuilder().round({ round: 1, head, review, ...made });
/** A NO-GO on `BEFORE`, then a GO on `head`; `before` alters the first round alone. */
const corrected = (head: string, before: Made = {}): JournalBuilder => goJournal(BEFORE, head, { each: BY_RUN, before });
const accepted = (head: string): JournalBuilder =>
  first(head, found(MEDIUM)).decision(head, { action: "accept", finding: { id: MEDIUM["id"], print: printOf(MEDIUM) }, actor: "orchestrator", name: null, changed_by_me: false });
const decided = (head: string): JournalBuilder => first(head, found(HIGH)).decision(head, { finding: { id: HIGH["id"], print: printOf(HIGH) } });

/** The records of a journal and the state of the head of the last one. */
function read(builder: JournalBuilder): Json {
  const entries: object = builder.entries;
  const records = builder.entries.filter((entry) => entry["kind"] === "record");
  const state = stateNow(entries as Parameters<typeof stateNow>[0], String(records.at(-1)?.["head"]));
  return { records: records.map((entry) => entry["content"]), state };
}

const replay = (result: string, head = NEXT): Json => ({
  ...{ id: DUE, print: printOf(MEDIUM), head, purpose: "correction" },
  ...{ on_head: { result, exit: result === "gone" ? 0 : 1, seconds: 0.1, output: "" }, on_other: null, accepted: result === "gone" },
});
/** The head `NEXT` is asked, and an entry keeps the GO of `REVIEWED` for it. */
const kept = (replays: readonly Json[], changes: Json = {}): Json => ({
  head: NEXT,
  join: { joined: [] },
  kept: {
    ...{ format: 1, seq: 9, at: "2026-12-26T10:00:00.000Z", previous: "0e".repeat(32), kind: "kept", from: REVIEWED, head: NEXT, main: "b2".repeat(20) },
    ...{ joined: [], replays, report: { name: "kept-9.txt", sha256: OTHER_SHA } },
  },
  ...changes,
});

/** An open gate and a GO for the head, but for `changes`. */
function ask(changes: Json): { readonly answer: string; readonly why: string } {
  const input: object = { setting: SETTING, version: NOW, comparisons: [measured(comparison(26))], ...read(first(HEAD, cleanReview())), kept: undefined, join: undefined, head: HEAD, ...changes };
  const given: unknown = gateAnswer(input as Parameters<typeof gateAnswer>[0]);
  return given as ReturnType<typeof ask>;
}

type Row = readonly [name: string, changes: Json, answer: "closed" | "pass" | "refused", why?: string | RegExp];

function expectAnswers(rows: readonly Row[]): void {
  for (const [name, changes, answer, why] of rows) {
    const given = ask(changes);
    expect(given.answer, `${name}: ${given.why}`).toBe(answer);
    expect(given.why.trim(), name).not.toBe("");
    if (why !== undefined) expect(given.why, name).toMatch(why);
  }
}

const NOT_MEASURED = "this version was not measured";
const NOT_ON_MAIN = "the threshold was not on main when the measure started";
const NOT_FINISHED = "the measure is not finished";
const NO_KIND = "no case of this kind was measured";
const NOT_REACHED = "the threshold is not reached";
const NOT_THE_ONE = "the review of this head is not the measured one";

const one = (item: Json): Json => ({ comparisons: [item] });

describe("REQ-069/S-2 the measure", () => {
  it("REQ-069/S-2/AC-1 passes a measure exactly at the threshold, and closes for every other with the reason of its step", () => {
    expectAnswers([
      ["exactly at both", {}, "pass"],
      ["no setting", { setting: section(), version: null, comparisons: [] }, "closed", "no threshold is decided"],
      ["no comparison", { comparisons: [] }, "closed", NOT_MEASURED],
      ["another text", one(measured(comparison(26, { versions: [version({ text_sha256: OTHER_SHA })] }))), "closed", NOT_MEASURED],
      ["another schema", one(measured(comparison(26, { versions: [version({ schema_sha256: OTHER_SHA })] }))), "closed", NOT_MEASURED],
      ["another model", one(measured(comparison(26, { versions: [version({ model: OTHER_MODEL })] }))), "closed", NOT_MEASURED],
      ["another effort", one(measured(comparison(26, { versions: [version({ effort: "low" })] }))), "closed", NOT_MEASURED],
      ["another mode", one(measured(comparison(26, { versions: [version({ mode: "joined" })] }))), "closed", NOT_MEASURED],
      ["a real case left out", one(measured(comparison(26, { cases: ["one", "planted"] }))), "closed", NOT_MEASURED],
      ["the print of another setting", one(measured(comparison(26, { gate_sha256: printIn(section({ ...GATE, min_found: 0.4 })) }))), "closed", NOT_ON_MAIN],
      ["no print", one(measured(comparison(26, { gate_sha256: null }))), "closed", NOT_ON_MAIN],
      ["a label missing", one(uncounted(comparison(26))), "closed", NOT_FINISHED],
      ["planted cases only", one(measured(comparison(26, { set_cases: [], cases: ["planted"] }), [NO_CASE])), "closed", NO_KIND],
      ["under the share", one(measured(comparison(26), [[spread(0.49), spread(2)]])), "closed", NOT_REACHED],
      ["above the false findings", one(measured(comparison(26), [[spread(0.5), spread(3)]])), "closed", NOT_REACHED],
    ]);
    expect(ask(one(uncounted(comparison(26)))).why).toContain("20261226T100000Z-abcd1234");
  });

  it("REQ-069/S-2/AC-1 refuses a setting that is not valid, whatever the measure", () => {
    const wrong: Readonly<Record<string, Json>> = {
      "a key more": { ...GATE, more: 1 },
      "a share of 0": { ...GATE, min_found: 0 },
      "a share above 1": { ...GATE, min_found: 1.5 },
      "a text for a number": { ...GATE, max_false: "2" },
    };
    expectAnswers(Object.entries(wrong).map(([name, gate]): Row => [name, { setting: section(gate) }, "refused", /review\.gate/]));
  });

  it("REQ-069/S-2/AC-2 counts the version of now, the worst run, every full comparison and the kind of the change", () => {
    const other = version({ text_sha256: OTHER_SHA });
    const nowSecond = comparison(26, { versions: [other, version()] });
    const nowFirst = comparison(26, { versions: [version(), other] });
    const [older, newer] = [comparison(25), comparison(26)];
    const partial = (day: number): Json => comparison(day, { cases: ["one"] });
    expectAnswers([
      ["the second version is the one of now, and does not reach it", one(measured(nowSecond, [REACHES, UNDER])), "closed", NOT_REACHED],
      ["the first version is the one of now, and does not reach it", one(measured(nowFirst, [UNDER, REACHES])), "closed", NOT_REACHED],
      ["the second version is the one of now, and alone reaches it", one(measured(nowSecond, [UNDER, REACHES])), "pass"],
      ["the first version is the one of now, and alone reaches it", one(measured(nowFirst, [REACHES, UNDER])), "pass"],
      ["the worst run finds too little", one(measured(newer, [[spread(0.4, 1), spread(0)]])), "closed", NOT_REACHED],
      ["the worst run says too much that is false", one(measured(newer, [[spread(1), spread(0, 3)]])), "closed", NOT_REACHED],
      ["the older one does not reach it", { comparisons: [measured(older, [UNDER]), measured(newer)] }, "closed", NOT_REACHED],
      ["the newer one does not reach it", { comparisons: [measured(older), measured(newer, [UNDER])] }, "closed", NOT_REACHED],
      ["the older one is unfinished", { comparisons: [uncounted(older), measured(newer)] }, "closed", /not finished.*20261225T100000Z/],
      ["the newer one is unfinished", { comparisons: [measured(older), uncounted(newer)] }, "closed", /not finished.*20261226T100000Z/],
      ["a part of the set does not reach it beside a full one", { comparisons: [measured(older), measured(partial(26), [UNDER])] }, "pass"],
      ["a part of the set is not counted beside a full one", { comparisons: [uncounted(partial(24)), measured(older), uncounted(partial(26))] }, "pass"],
      ["a part of the set reaches it beside a full one that does not", { comparisons: [measured(older, [UNDER]), measured(partial(26))] }, "closed", NOT_REACHED],
      ["no case has the kind of the change", one(measured(newer, [REACHES], [NO_CASE])), "closed", NO_KIND],
      ["the cases of the kind have low defects only", one(measured(newer, [REACHES], [[null, spread(0)]])), "closed", NO_KIND],
      ["all the cases reach it, and not those of the kind", one(measured(newer, [REACHES], [UNDER])), "closed", NOT_REACHED],
      ["the cases of the kind reach it, and not all", one(measured(newer, [UNDER], [REACHES])), "closed", NOT_REACHED],
    ]);
  });

  it("REQ-069/S-2/AC-2 takes the print and the set of the newest full comparison, wherever it is in the list", () => {
    const [older, newer] = [comparison(25), comparison(26)];
    const [otherSet, noPrint] = [comparison(24, { set_commit: "e7".repeat(20) }), comparison(23, { gate_sha256: null })];
    const all: object[] = [noPrint, older, otherSet, newer, comparison(27, { cases: ["one"] })];
    const idsOf = (items: readonly object[]): string[] => {
      const value: object = items;
      return measureOf(value as Parameters<typeof measureOf>[0], NOW).map((item: { readonly id: string }) => item.id);
    };
    const wanted = [newer["id"], older["id"]];
    expect(idsOf(all)).toEqual(wanted);
    expect(idsOf(all.toReversed())).toEqual(wanted);
    expect(idsOf([comparison(27, { cases: ["one"] })])).toEqual([]);

    const newest = measured(comparison(28, { gate_sha256: null }));
    expectAnswers([
      ["an older set does not count", { comparisons: [uncounted(otherSet), measured(newer)] }, "pass"],
      ["the newest one started without the threshold", { comparisons: [newest, measured(newer)] }, "closed", NOT_ON_MAIN],
      ["the same, the newest at the end", { comparisons: [measured(newer), newest] }, "closed", NOT_ON_MAIN],
    ]);
  });
});

describe("REQ-069/S-2 the kind of the change", () => {
  it("REQ-069/S-2/AC-2 is code while a code file differs or the last review was one of code, else documents", () => {
    type Input = Parameters<typeof changeKind>;
    const kind = (files: readonly Json[], last?: string): string => {
      const record: object | undefined = last === undefined ? undefined : reviewRecord({ envelope: reviewEnvelope({ review_kind: last }) });
      const given: object = files;
      return changeKind(given as Input[0], record as Input[1]);
    };
    const [source, guide] = [{ path: "src/half.ts", kind: "code", change: "modified" }, { path: "docs/guide.md", kind: "document", change: "modified" }];
    expect([kind([source, guide]), kind([guide]), kind([])], "no record").toEqual(["code", "documents", "documents"]);
    // One code file that still differs is never judged by the rule of the documents, whatever the last record says.
    expect([kind([guide, source], "documents"), kind([guide], "documents")], "after documents").toEqual(["code", "documents"]);
    expect([kind([source], "code"), kind([guide], "code")], "after code").toEqual(["code", "code"]);
  });
});

describe("REQ-069/S-2 the answer of an open gate", () => {
  it("REQ-069/S-2/AC-3 passes the reviewed head alone, and names an older text", () => {
    expectAnswers([
      ["a GO", {}, "pass"],
      ["a GO after a corrected round", read(corrected(HEAD)), "pass"],
      ["a DECIDED-BY-USER", read(decided(HEAD)), "pass"],
      ["an accepted finding", read(accepted(HEAD)), "pass"],
      ["an older review text", read(first(HEAD, cleanReview(), ranWith({ text_sha256: OTHER_SHA }))), "pass", /text/i],
      ["an older schema", read(first(HEAD, cleanReview(), ranWith({ schema_sha256: OTHER_SHA }))), "pass", /schema/i],
      ["a NO-GO", read(first(HEAD, found(HIGH))), "refused", /NO-GO/],
      ["a NO-GO for a medium finding that nobody accepted", read(first(HEAD, found(MEDIUM))), "refused", /NO-GO/],
      ["a GO of another head", read(first(LATER, cleanReview())), "refused"],
      ["no record", read(new JournalBuilder()), "refused", /record/i],
    ]);
    expect(ask(read(first(HEAD, cleanReview(), ranWith({ text_sha256: OTHER_SHA })))).why).not.toBe(ask({}).why);
  });

  it("REQ-069/S-2/AC-3 leaves a GO that the measured review did not give in every round to the report of today, and never a NO-GO", () => {
    const byHand = first(BEFORE, found(HIGH), BY_HAND).round({ round: 2, head: HEAD, review: found(HIGH), ...BY_RUN });
    expectAnswers([
      ["a first round by hand", read(corrected(HEAD, BY_HAND)), "closed", NOT_THE_ONE],
      ["a first round that another model answered", read(corrected(HEAD, OTHER_ANSWERED)), "closed", NOT_THE_ONE],
      ["a first round at another effort", read(corrected(HEAD, ranWith({ effort: "low" }))), "closed", NOT_THE_ONE],
      ["a first round in another mode", read(corrected(HEAD, ranWith({ mode: "second-pass" }))), "closed", NOT_THE_ONE],
      ["the only round by hand", read(first(HEAD, cleanReview(), BY_HAND)), "closed", NOT_THE_ONE],
      ["a kept GO after a first round by hand", { ...read(corrected(REVIEWED, BY_HAND)), ...kept([replay("gone")]) }, "closed", NOT_THE_ONE],
      ["a NO-GO after a first round by hand", read(byHand), "refused", /NO-GO/],
      ["a GO of another head after a first round by hand", read(corrected(LATER, BY_HAND)), "refused"],
    ]);
  });

  it("REQ-069/S-2/AC-3 passes a kept GO with its proofs, and refuses it when one is not made", () => {
    const go = read(corrected(REVIEWED));
    const from = new RegExp(`GO kept from ${REVIEWED}`);
    const third = (review: Json): Json => read(corrected(REVIEWED).round({ round: 3, head: LATER, review, ...BY_RUN }));
    expectAnswers([
      ["after a GO", { ...go, ...kept([replay("gone")]) }, "pass", from],
      ["after the NO-GO whose finding was accepted", { ...read(accepted(REVIEWED)), ...kept([]) }, "pass", from],
      ["followed by a NO-GO", { ...third(found(HIGH)), head: NEXT }, "refused", /NO-GO/],
      ["kept from another head than the last one", { ...third(cleanReview()), ...kept([replay("gone")]) }, "refused"],
      ["a fault of the join", { ...go, ...kept([replay("gone")], { join: { fault: "src/half.ts: its added lines are not the same" } }) }, "refused", /half\.ts/],
      ["no proof of the join", { ...go, ...kept([replay("gone")], { join: undefined }) }, "refused"],
      ["a due proof absent", { ...go, ...kept([]) }, "refused"],
      ["a due proof still there", { ...go, ...kept([replay("still there")]) }, "refused"],
      ["a due proof of another head", { ...go, ...kept([replay("gone", REVIEWED)]) }, "refused"],
      ["a DECIDED-BY-USER, which is never kept", { ...read(decided(REVIEWED)), ...kept([]) }, "refused"],
    ]);
  });
});
