import { describe, expect, it } from "vitest";
import { ACCEPTED_LISTS, acceptedProblems, readAcceptedList } from "../../../src/check/accepted.ts";
import type { Problem } from "../../../src/spec/read.ts";

const ESLINT = "eslint-suppressions.json";
const KNIP = ".knip-suppressions.json";
const JSCPD = ".jscpd-baseline.json";
const REASONS = ".factory/quality/accepted.yaml";

type Counts = Readonly<Record<string, Readonly<Record<string, unknown>>>>;

/** A list of ESLint: the count of each rule of each file. */
function eslint(files: Counts): string {
  const list = Object.entries(files).map(([file, rules]) => [file, Object.fromEntries(Object.entries(rules).map(([rule, count]) => [rule, { count }]))] as const);
  return JSON.stringify(Object.fromEntries(list));
}

const knip = (suppressions: object, version = 1): string => JSON.stringify({ version, suppressions });
const jscpd = (fingerprints: object, version = 2): string => JSON.stringify({ version, fingerprints });

interface Item {
  readonly list: string;
  readonly entry: string;
  readonly count: unknown;
  readonly reason: string;
}

/** A reason of exactly 10 characters, the shortest one. */
const reason = (list: string, entry: string, count: unknown): Item => ({ list, entry, count, reason: "0123456789" });

/** A reasons file; JSON is YAML too. */
const reasonsText = (accept: readonly object[], top: object = { format: 1 }): string => JSON.stringify({ ...top, accept });

interface Outcome {
  readonly problems: readonly Problem[];
  readonly starts: readonly { readonly path: string; readonly entries: number }[];
  readonly lists: number;
}

type Texts = Readonly<Record<string, string>>;

const BASE_ESLINT = eslint({ "src/a.ts": { "no-console": 4, "max-depth": 2 } });
const BASE_KNIP = knip({ "src/a.ts": { exports: { open: {} } } });
const BASE: Texts = { [ESLINT]: BASE_ESLINT, [KNIP]: BASE_KNIP };

/** Compares `head` with `base`; `accept` is the text of the reasons, or its items. */
function compare(head: Texts, accept?: string | readonly Item[], base: Texts = BASE): Outcome {
  const reasons = accept === undefined || typeof accept === "string" ? accept : reasonsText(accept);
  return acceptedProblems({ base: new Map(Object.entries(base)), head: new Map(Object.entries(head)), reasons });
}

/** The code and the path of each problem, sorted. */
const found = (outcome: Outcome): string[] => outcome.problems.map((item) => `${item.code} ${item.path ?? ""}`).sort();

describe("REQ-067/S-2 the lists of accepted findings", () => {
  it("REQ-067/S-2/AC-1 reads the entries and the counts of the list of each tool, and an empty list as no entry", () => {
    expect([...ACCEPTED_LISTS].sort()).toEqual([ESLINT, KNIP, JSCPD].sort());

    const ofEslint = readAcceptedList(ESLINT, eslint({ "src/a.ts": { "no-console": 4, "max-depth": 1 }, "src/b.ts": { "no-console": 2 } }));
    expect(ofEslint).toEqual(new Map([["src/a.ts no-console", 4], ["src/a.ts max-depth", 1], ["src/b.ts no-console", 2]]));

    const ofKnip = readAcceptedList(KNIP, knip({ "src/a.ts": { exports: { Box: { open: {}, close: {} }, start: {} } }, "src/b.ts": { cycles: { "src/c.ts": {} } } }));
    expect(ofKnip).toEqual(new Map([["src/a.ts exports Box open", 1], ["src/a.ts exports Box close", 1], ["src/a.ts exports start", 1], ["src/b.ts cycles src/c.ts", 1]]));

    const ofJscpd = readAcceptedList(JSCPD, jscpd({ abc123: 1, def456: 3 }));
    expect(ofJscpd).toEqual(new Map([["abc123", 1], ["def456", 3]]));

    expect(readAcceptedList(ESLINT, "{}")).toEqual(new Map());
    expect(readAcceptedList(KNIP, knip({}))).toEqual(new Map());
    expect(readAcceptedList(JSCPD, jscpd({}))).toEqual(new Map());
  });

  it("REQ-067/S-2/AC-1 refuses a text that does not have the form of its tool", () => {
    const ofEslint = eslint({ "src/a.ts": { "no-console": 4 } });
    const ofKnip = knip({ "src/a.ts": { exports: { open: {} } } });
    const ofJscpd = jscpd({ abc123: 1 });
    const refused: readonly (readonly [string, string])[] = [
      ...[ESLINT, KNIP, JSCPD].flatMap((path) => ["", "not json", "[]", "null"].map((text) => [path, text] as const)),
      [KNIP, knip({}, 2)],
      [JSCPD, jscpd({}, 1)],
      ...[0, 1.5, "2", -1].flatMap((count) => [
        [ESLINT, eslint({ "src/a.ts": { "no-console": 4, "max-depth": count } })] as const,
        [JSCPD, jscpd({ abc123: 1, def456: count })] as const,
      ]),
      [KNIP, knip({ "src/a.ts": { exports: { open: 1 } } })],
      [ESLINT, ofKnip],
      [ESLINT, ofJscpd],
      [KNIP, ofEslint],
      [KNIP, ofJscpd],
      [JSCPD, ofEslint],
      [JSCPD, ofKnip],
    ];
    for (const [path, text] of refused) expect(readAcceptedList(path, text), `${path} ${text}`).toBeUndefined();
  });
});

describe("REQ-067/S-2 the comparison of two states of the lists", () => {
  it("REQ-067/S-2/AC-2 asks a reason with the exact count for an added entry and for a raised count", () => {
    const grown: readonly { readonly head: Texts; readonly list: string; readonly entry: string; readonly from: number; readonly to: number }[] = [
      { head: { ...BASE, [ESLINT]: eslint({ "src/a.ts": { "no-console": 4, "max-depth": 2 }, "src/b.ts": { "no-eval": 3 } }) }, list: ESLINT, entry: "src/b.ts no-eval", from: 0, to: 3 },
      { head: { ...BASE, [ESLINT]: eslint({ "src/a.ts": { "no-console": 7, "max-depth": 2 } }) }, list: ESLINT, entry: "src/a.ts no-console", from: 4, to: 7 },
      { head: { ...BASE, [KNIP]: knip({ "src/a.ts": { exports: { open: {}, Box: { shut: {} } } } }) }, list: KNIP, entry: "src/a.ts exports Box shut", from: 0, to: 1 },
    ];
    for (const { head, list, entry, from, to } of grown) {
      const without = compare(head);
      expect(found(without), entry).toEqual([`ACCEPTED_WITHOUT_REASON ${list}`]);
      const message = without.problems[0]?.message ?? "";
      expect(message).toContain(entry);
      expect(message.replace(entry, "")).toMatch(new RegExp(`\\b${String(from)}\\b`));
      expect(message.replace(entry, "")).toMatch(new RegExp(`\\b${String(to)}\\b`));

      // A reason for another count, higher or not, accepts nothing and is stale.
      const other = compare(head, [reason(list, entry, to + 1)]);
      expect(found(other), entry).toEqual([`ACCEPTED_REASON_STALE ${REASONS}`, `ACCEPTED_WITHOUT_REASON ${list}`]);

      expect(compare(head, [reason(list, entry, to)]), entry).toEqual({ problems: [], starts: [], lists: 2 });
    }
  });

  it("REQ-067/S-2/AC-2 lets a list shrink but not go away, and refuses a reason that names an old state", () => {
    const old = [reason(ESLINT, "src/a.ts no-console", 4)];
    const shrunk: readonly Texts[] = [
      { ...BASE, [ESLINT]: eslint({ "src/a.ts": { "no-console": 3, "max-depth": 2 } }) },
      { ...BASE, [ESLINT]: eslint({ "src/a.ts": { "max-depth": 2 } }) },
      { ...BASE, [ESLINT]: "{}" },
    ];
    // A reason stays good as long as its entry keeps its count.
    expect(compare(BASE, old)).toEqual({ problems: [], starts: [], lists: 2 });
    for (const head of shrunk) {
      expect(compare(head), head[ESLINT]).toEqual({ problems: [], starts: [], lists: 2 });
      expect(found(compare(head, old)), head[ESLINT]).toEqual([`ACCEPTED_REASON_STALE ${REASONS}`]);
    }

    const removed = compare({ [KNIP]: BASE_KNIP });
    expect(found(removed)).toEqual([`ACCEPTED_LIST_MISSING ${ESLINT}`]);
    expect(removed.lists).toBe(1);

    // Neither the entries nor the reasons of a list that cannot be read are judged.
    for (const accept of [undefined, old]) {
      const unreadable = compare({ ...BASE, [ESLINT]: "not json" }, accept);
      expect(found(unreadable)).toEqual([`ACCEPTED_LIST_INVALID ${ESLINT}`]);
      expect([unreadable.starts, unreadable.lists]).toEqual([[], 2]);
    }
  });

  it("REQ-067/S-2/AC-2 takes no reason at all from a reasons file that is not valid", () => {
    const entry = "src/a.ts no-console";
    const head = { ...BASE, [ESLINT]: eslint({ "src/a.ts": { "no-console": 7, "max-depth": 2 } }) };
    const good = reason(ESLINT, entry, 7);
    expect(found(compare(head, [good]))).toEqual([]);
    const wrong: readonly string[] = [
      "",
      "accept: [",
      reasonsText([good], { format: 2 }),
      reasonsText([good], { format: 1, note: "more" }),
      reasonsText([{ ...good, note: "more" }]),
      reasonsText([{ ...good, reason: "012345678" }]),
      reasonsText([{ ...good, reason: "  012345678  " }]),
      reasonsText([good, good]),
      reasonsText([good, { ...good, count: 8 }]),
      reasonsText([good, reason("other.json", entry, 7)]),
      reasonsText([good, reason(ESLINT, "src/a.ts max-depth", 0)]),
      reasonsText([good, reason(ESLINT, "src/a.ts max-depth", "2")]),
    ];
    for (const text of wrong) {
      expect([...new Set(found(compare(head, text)))], text).toEqual([`ACCEPTED_REASONS_INVALID ${REASONS}`, `ACCEPTED_WITHOUT_REASON ${ESLINT}`]);
    }
  });

  it("REQ-067/S-2/AC-2 takes a list that only the head has as a start, but not one whose base cannot be read", () => {
    const head = { ...BASE, [JSCPD]: jscpd({ abc123: 1, def456: 3 }) };
    expect(compare(head)).toEqual({ problems: [], starts: [{ path: JSCPD, entries: 2 }], lists: 3 });

    for (const text of ["", "not json"]) {
      const base = { ...BASE, [JSCPD]: text };
      const refused = compare(head, undefined, base);
      expect(found(refused)).toEqual([`ACCEPTED_WITHOUT_REASON ${JSCPD}`, `ACCEPTED_WITHOUT_REASON ${JSCPD}`]);
      expect([refused.starts, refused.lists]).toEqual([[], 3]);
      expect(compare(head, [reason(JSCPD, "abc123", 1), reason(JSCPD, "def456", 3)], base)).toEqual({ problems: [], starts: [], lists: 3 });
    }
  });
});
