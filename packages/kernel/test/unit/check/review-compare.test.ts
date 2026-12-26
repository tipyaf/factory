import { describe, expect, it } from "vitest";
import { memory, scoreVersions } from "../../../src/check/review-compare.ts";
import { findingPrint } from "../../../src/check/review-journal.ts";
import { decide } from "../../../src/check/review-verdict.ts";
import type { Problem } from "../../../src/spec/read.ts";
import { cleanReview, goResult, HEAD, reviewEnvelope, reviewRecord, type Json } from "../../support/review-file.ts";
import { HIGH } from "../../support/review-journal.ts";

const FILE_A = "docs/a.md";
const FILE_B = "docs/b.md";
const MODEL = "claude-sonnet-5-6";

const finding = (title: string, severity: string, kind: string): Json => ({ ...HIGH, title, severity, class: kind, where: [{ file: FILE_A, line: 5, quote: "the fifth line" }] });
const print = (item: Json): string => {
  const value: object = item;
  return findingPrint(value as Parameters<typeof findingPrint>[0]);
};

const REST = finding("The rest is lost", "high", "wrong-logic");
/** The same defect as `REST`, with another severity and class than the sheet gives. */
const REST_AGAIN = finding("The half is cut", "medium", "other");
const ODD = finding("No odd number is tried", "medium", "unproven-behaviour");
const NAME = finding("The name lies", "low", "false-statement");
const NOT_TRUE = finding("The guard is open", "medium", "guard-bypass");
const NOT_TRUE_LOW = finding("The word is old", "low", "other");
const NOT_TRUE_TWO = finding("The old form fails", "medium", "regression");
const NOT_ON_SHEET = finding("The comment is stale", "low", "other");
const SECOND = finding("The second half is wrong", "medium", "regression");
const PLANTED = finding("An error passes", "high", "fail-open");

/** What `outcome` does with the two files, beside the findings. */
interface Session {
  readonly findings?: readonly Json[];
  readonly unread?: string;
  readonly notSeen?: readonly string[];
  readonly notDisplayed?: readonly Json[];
  readonly cost?: number;
}

function outcome({ findings = [], unread, notSeen = [], notDisplayed = [], cost = 0.5 }: Session): Json {
  const paths = [FILE_A, FILE_B];
  const envelope = reviewEnvelope({ files_to_cover: paths, changed_files: paths.map((path) => ({ path, kind: "document", change: "modified" })), targets: [], review_kind: "documents" });
  const named = findings.map((item, index): Json => ({ ...item, id: `R1-${String(index + 1)}` }));
  const read = (path: string): Json => ({ path, read: "reviewed", result: path === FILE_A && named.length > 0 ? "reported" : "no_defect" });
  const review = { ...cleanReview(), test_proofs: [], findings: named, files: paths.map((path) => (path === unread ? { path, read: "not_reviewed", why: "no time" } : read(path))) };
  const open = named.map((item) => ({ finding: item, since: 1, result: "new" }));
  const seen = { finished: true, not_seen: notSeen, not_displayed: notDisplayed };
  const asked: object = { envelope, review, open: new Map(open.map((item) => [String(item.finding["id"]), item])), seen, decisions: [], previous: [] };
  const result = goResult({ ...decide(asked as Parameters<typeof decide>[0]) });
  const sessions = [{ pass: 1, attempt: 1, state: "finished", cost_usd: cost, model: MODEL }];
  return { record: reviewRecord({ envelope, review, open, seen, result, made_by: "run", sessions, model: MODEL }), stopped: null, stopped_by: null, sessions, cost_usd: cost, problems: [] };
}

const noRecord = (by: "review" | "runner", cost: number): Json => ({ record: null, stopped: "no verdict", stopped_by: by, sessions: [], cost_usd: cost, problems: [] });

const trial = (run: number, version: number, name: string, result: Json, tried = 1): Json => ({ format: 1, run, version, case: name, try: tried, outcome: result });

const place = (file: string, from: number, to: number): Json => ({ file, from, to });
const defect = (id: string, seen: string, kind: string, severity: string, where: readonly Json[]): Json => ({ id, first_seen: seen, class: kind, severity, where, text: `The defect ${id}.` });
const sheet = (id: string, planted: boolean, defects: readonly Json[]): Json => ({
  ...{ format: 1, id, planted, pr: planted ? null : 7, main: "b2".repeat(20), head: HEAD, title: id, description: "Two documents." },
  defects: defects.map((item) => (planted ? item : { ...item, corrected_by: "c4".repeat(20) })),
});

// The id of a defect counts within its case only.
const CASES = [
  sheet("one", false, [
    defect("d-1", "first_review", "wrong-logic", "high", [place(FILE_A, 5, 8)]),
    defect("d-2", "later", "unproven-behaviour", "medium", [place(FILE_A, 10, 12), place(FILE_B, 1, 3)]),
    defect("d-3", "first_review", "false-statement", "low", [place(FILE_A, 20, 22)]),
  ]),
  sheet("two", false, [defect("d-1", "later", "regression", "medium", [place(FILE_A, 1, 2)])]),
  sheet("planted", true, [defect("d-1", "first_review", "fail-open", "high", [place(FILE_A, 5, 5)])]),
];

const RUNS: readonly Json[] = [
  // The higher try is before the lower one: the number decides, not the place.
  trial(2, 0, "two", outcome({ findings: [SECOND], cost: 0.25 }), 2),
  trial(2, 0, "two", noRecord("runner", 0.125)),
  // A range that is not displayed touches the last line of `d-3`.
  trial(1, 0, "one", outcome({ findings: [REST, REST_AGAIN, NOT_TRUE, NOT_ON_SHEET], notDisplayed: [{ path: FILE_A, ranges: [{ from: 22, to: 30 }] }] })),
  trial(1, 0, "two", outcome({ cost: 0.25 })),
  trial(1, 0, "planted", outcome({ findings: [PLANTED] })),
  trial(2, 0, "one", noRecord("review", 0.75)),
  trial(2, 0, "planted", outcome({})),
  trial(1, 1, "one", outcome({ findings: [REST, ODD, NAME, NOT_TRUE, NOT_TRUE_LOW] })),
  trial(1, 1, "two", outcome({ findings: [NOT_TRUE_TWO], notSeen: [FILE_A] })),
  trial(1, 1, "planted", outcome({ findings: [PLANTED], cost: 0.25 })),
  // `d-2` has two files, and one of them was not read.
  trial(2, 1, "one", outcome({ unread: FILE_B })),
  trial(2, 1, "two", outcome({})),
  trial(2, 1, "planted", outcome({ findings: [PLANTED], cost: 0.25 })),
];

const label = (name: string, item: Json, given: Json | "new" | "false"): Json => ({ case: name, print: print(item), label: given, reason: "It was read beside the sheet." });
const LABELS = [
  label("one", REST, { defect: "d-1" }),
  label("one", REST_AGAIN, { defect: "d-1" }),
  label("one", ODD, { defect: "d-2" }),
  label("one", NAME, { defect: "d-3" }),
  label("one", NOT_TRUE, "false"),
  label("one", NOT_TRUE_LOW, "false"),
  label("one", NOT_ON_SHEET, "new"),
  label("two", SECOND, { defect: "d-1" }),
  label("two", NOT_TRUE_TWO, "false"),
  label("planted", PLANTED, { defect: "d-1" }),
];

const version = (text: string): Json => ({ text: text.repeat(20), text_sha256: text.repeat(32), schema_sha256: "0c".repeat(32), model: MODEL, effort: "high", mode: "one" });
const COMPARISON: Json = {
  ...{ format: 1, id: "20261226T100000Z-abcd1234", started_at: "2026-12-26T10:00:00.000Z", main: "b2".repeat(20), gate_sha256: null, set_commit: "d5".repeat(20) },
  ...{ set_cases: ["one", "two"], cases: ["one", "two", "planted"], runs: 2, versions: [version("e6"), version("f7")] },
};

function scored(changes: { readonly comparison?: Json; readonly cases?: readonly Json[]; readonly runs?: readonly Json[]; readonly labels?: readonly Json[] | null } = {}): object {
  const { comparison = COMPARISON, cases = CASES, runs = RUNS, labels = LABELS } = changes;
  const input: object = { comparison, cases, runs, labels: labels === null ? null : { format: 1, by: "Ada", at: "2026-12-26T12:00:00.000Z", labels } };
  return scoreVersions(input as Parameters<typeof scoreVersions>[0]);
}

const spread = (low: number, high = low): Json => ({ low, high });
const NONE = spread(0);
type Seen = readonly [firstReview: Json, later: Json] | null;
const tally = (total: Json, classes: Json, [high, medium, low]: readonly [Json, Json, Json], seen: Seen): Json => ({
  total,
  by_class: classes,
  by_severity: { high, medium, low },
  by_first_seen: seen === null ? null : { first_review: seen[0], later: seen[1] },
});
const NOTHING = tally(NONE, {}, [NONE, NONE, NONE], null);
const ONE = spread(0, 1);

const EXPECTED = [
  {
    version: 0,
    real: {
      found: tally(spread(1), { "wrong-logic": ONE, regression: ONE }, [ONE, ONE, NONE], [ONE, ONE]),
      missed: tally(
        spread(3),
        { "wrong-logic": ONE, "unproven-behaviour": spread(1), "false-statement": spread(1), regression: ONE },
        [ONE, spread(1, 2), spread(1)],
        [spread(1, 2), spread(1, 2)],
      ),
      false: tally(ONE, { "guard-bypass": ONE }, [NONE, ONE, NONE], null),
      new: tally(ONE, { other: ONE }, [NONE, NONE, ONE], null),
      share_found: spread(1 / 3),
      false_a_case: ONE,
      missed_displayed: spread(0, 2),
      verdicts: { right: spread(1), wrong: ONE, none: ONE },
      cost_usd: 1.875,
    },
    planted: {
      found: tally(ONE, { "fail-open": ONE }, [ONE, NONE, NONE], [ONE, NONE]),
      missed: tally(ONE, { "fail-open": ONE }, [ONE, NONE, NONE], [ONE, NONE]),
      false: NOTHING,
      new: NOTHING,
      share_found: ONE,
      false_a_case: NONE,
      missed_displayed: ONE,
      verdicts: { right: ONE, wrong: ONE, none: NONE },
      cost_usd: 1,
    },
  },
  {
    version: 1,
    real: {
      found: tally(spread(0, 3), { "wrong-logic": ONE, "unproven-behaviour": ONE, "false-statement": ONE }, [ONE, ONE, ONE], [spread(0, 2), ONE]),
      missed: tally(
        spread(1, 4),
        { "wrong-logic": ONE, "unproven-behaviour": ONE, "false-statement": ONE, regression: spread(1) },
        [ONE, spread(1, 2), ONE],
        [spread(0, 2), spread(1, 2)],
      ),
      false: tally(spread(0, 3), { "guard-bypass": ONE, other: ONE, regression: ONE }, [NONE, spread(0, 2), ONE], null),
      new: NOTHING,
      share_found: spread(0, 2 / 3),
      false_a_case: spread(0, 2),
      missed_displayed: spread(0, 3),
      verdicts: { right: spread(1, 2), wrong: ONE, none: NONE },
      cost_usd: 2,
    },
    planted: {
      found: tally(spread(1), { "fail-open": spread(1) }, [spread(1), NONE, NONE], [spread(1), NONE]),
      missed: tally(NONE, {}, [NONE, NONE, NONE], [NONE, NONE]),
      false: NOTHING,
      new: NOTHING,
      share_found: spread(1),
      false_a_case: NONE,
      missed_displayed: NONE,
      verdicts: { right: spread(1), wrong: NONE, none: NONE },
      cost_usd: 0.5,
    },
  },
];

const codesOf = (value: object): string[] => ("problems" in value ? [...new Set((value.problems as readonly Problem[]).map((item) => item.code))] : []);

describe("REQ-070/S-4 the counts", () => {
  it("REQ-070/S-4/AC-1 counts from the labels, each number over the cases of one run, with the planted cases apart", () => {
    expect(scored()).toEqual({ versions: EXPECTED });
  });

  it("REQ-070/S-4/AC-1 gives no share when no real case is there", () => {
    const planted = (items: readonly Json[], key: string): Json[] => items.filter((item) => item[key] === "planted");
    const answer = scored({ comparison: { ...COMPARISON, set_cases: [], cases: ["planted"] }, cases: planted(CASES, "id"), runs: planted(RUNS, "case"), labels: planted(LABELS, "case") });
    expect(codesOf(answer)).toEqual([]);
    const { versions } = answer as { readonly versions: readonly { readonly real: Json; readonly planted: Json }[] };
    expect(versions.map(({ real }) => [real["share_found"], real["false_a_case"]])).toEqual([[null, null], [null, null]]);
    expect(versions.map((item) => item.planted)).toEqual(EXPECTED.map((item) => item.planted));
  });

  it("REQ-070/S-4/AC-1 gives no count while a label or a trial is missing, or the last try of a trial is not done", () => {
    for (const [name, changes, code] of [
      ["one label missing", { labels: LABELS.slice(1) }, "COMPARE_LABELS_MISSING"],
      ["the label of the same print in another case", { labels: LABELS.map((item) => (item === LABELS[0] ? { ...item, case: "two" } : item)) }, "COMPARE_LABELS_MISSING"],
      ["no label", { labels: null }, "COMPARE_LABELS_MISSING"],
      ["one trial missing", { runs: RUNS.slice(0, -1) }, "COMPARE_RUNS_MISSING"],
      ["a last try that is not done", { runs: [...RUNS, trial(1, 0, "planted", noRecord("runner", 0), 2)] }, "COMPARE_RUNS_MISSING"],
    ] as const) {
      const answer = scored(changes);
      expect(codesOf(answer), name).toEqual([code]);
      expect(answer, name).not.toHaveProperty("versions");
    }
  });
});

describe("REQ-070/S-4 the memory", () => {
  const AT = "2026-12-26T10:00:00.000Z";
  const NOTE = "withdrawn before; data, not a rule";

  interface Withdrawn {
    readonly item: Json;
    readonly reason?: string;
    readonly result?: string;
    /** S-3 refused the withdrawal. */
    readonly stands?: boolean;
  }
  /** Two records of one pull request: the findings, then a recheck of each, `at` this time. */
  function journal(pr: number, at: string, given: readonly Withdrawn[]): Json {
    const items = given.map((one, index) => ({ ...one, item: { ...one.item, id: `R1-${String(index + 1)}` } }));
    const open = items.map(({ item }) => ({ finding: item, since: 1, result: "new" }));
    const rechecks = items.map(({ item, reason = "The caller gives no such number.", result = "withdrawn" }) => ({ id: item["id"], result, evidence: reason }));
    const first = reviewRecord({ envelope: reviewEnvelope({ pr, trial: false }), review: { ...cleanReview(), findings: items.map(({ item }) => item) }, open });
    const left = open.filter((_, index) => items[index]?.stands === true).map((item) => ({ ...item, result: "stands" }));
    const second = reviewRecord({ envelope: reviewEnvelope({ pr, trial: false, round: 2 }), review: { ...cleanReview(), rechecks, missed_low: [] }, open: left });
    return { pr, records: [{ at: "2026-11-01T10:00:00.000Z", record: first }, { at, record: second }] };
  }
  function remembered(journals: readonly (Json | null)[]): { readonly value: string; readonly held: Json } {
    const input: object = journals;
    const fact: object = memory(input as Parameters<typeof memory>[0], [FILE_A], AT);
    const { value, ...others } = fact as { readonly value: string };
    expect(others).toEqual({ name: "withdrawn-findings", command: "fx review", at: AT });
    return { value, held: JSON.parse(value) as Json };
  }

  it("REQ-070/S-4/AC-5 holds only what was withdrawn for good on a file of the change, with long texts cut", () => {
    const long = { ...REST, problem: "p".repeat(900), where: [{ file: FILE_B, whole: true }, { file: FILE_A, line: 5, quote: "the fifth line" }] };
    const { held } = remembered([
      journal(8, "2026-12-20T10:00:00.000Z", [
        { item: ODD },
        { item: NAME, result: "closed" },
        { item: NOT_TRUE, stands: true },
        { item: { ...SECOND, where: [{ file: FILE_B, line: 1, quote: "the first line" }] } },
      ]),
      null,
      journal(9, "2026-12-21T10:00:00.000Z", [{ item: long, reason: "r".repeat(900) }]),
    ]);
    expect(held).toEqual({
      note: NOTE,
      journals_left_out: 1,
      findings: [
        // The newest first, each with its first place.
        { pr: 9, class: "wrong-logic", file: FILE_B, line: null, title: REST["title"], problem: "p".repeat(500), reason: "r".repeat(500) },
        { pr: 8, class: "unproven-behaviour", file: FILE_A, line: 5, title: ODD["title"], problem: ODD["problem"], reason: "The caller gives no such number." },
      ],
    });
  });

  it("REQ-070/S-4/AC-5 leaves the oldest out until the value fits in a fact", () => {
    // JSON writes each of these characters as six.
    const wide = "\u0001".repeat(500);
    const titles = Array.from({ length: 20 }, (_, index) => `The finding ${String(index + 10)}`);
    const journals = titles.map((title, index) => journal(index + 10, `2026-12-${String(index + 1).padStart(2, "0")}T10:00:00.000Z`, [{ item: { ...REST, title, problem: wide }, reason: wide }]));
    const { value, held } = remembered(journals);
    const kept = held["findings"] as Json[];
    expect(kept.map((item) => item["title"])).toEqual(titles.toReversed().slice(0, kept.length));
    expect(value.length).toBeLessThanOrEqual(80_000);
    // One more would not fit.
    expect(value.length + JSON.stringify(kept[0]).length + 1).toBeGreaterThan(80_000);
  });
});
