import { describe, expect, it } from "vitest";
import { importEvents, numberEvents, projectMarks } from "../../../src/rules/events.ts";

type Marks = Parameters<typeof projectMarks>[0];
type Checkout = Marks["checkouts"][number];
type Sighting = Marks["sightings"][number];
type Import = Parameters<typeof importEvents>[0];
type Added = Import["added"][number];
type Event = Parameters<typeof numberEvents>[1]["events"][number];

const AT = "2026-12-23T10:00:00.000Z";

const SEEN: Sighting = { project: "alpha", kind: "steps", sha256: "a".repeat(64), checkout: "/work/one", origin: "checkout", line: 1 };
const HELD: Marks = {
  checkouts: [
    { project: "alpha", path: "/work/one", mainCommit: "1".repeat(40) },
    { project: "alpha", path: "/work/two", mainCommit: "2".repeat(40) },
    { project: "beta", path: "/work/other", mainCommit: "3".repeat(40) },
  ],
  sightings: [
    SEEN,
    { ...SEEN, checkout: "/work/two", line: 4 },
    { ...SEEN, kind: "runs", sha256: "b".repeat(64), line: 2 },
    { ...SEEN, project: "beta", checkout: "/work/other" },
  ],
};

/** The same copy with another first sighting, which is one of `alpha`. */
function withSighting(change: Partial<Sighting>): Marks {
  return { ...HELD, sightings: [{ ...SEEN, ...change }, ...HELD.sightings.slice(1)] };
}

/** An import that is neither the first nor of a new epoch, from the copy `HELD`. */
function change(after: Marks, input: Partial<Import> = {}): ReturnType<typeof importEvents> {
  return importEvents({ first: false, newEpoch: false, at: AT, added: [], before: projectMarks(HELD), after: projectMarks(after), ...input });
}

function added(record: number, target: string | null, project = "alpha"): Added {
  return { project, kind: "steps", record, target };
}

function copyEvent(project: string): Event {
  return { project, kind: "copy", record: null, request: null, story: null, at: AT };
}

function addedEvent(record: number, request: string | null, story: string | null, project = "alpha"): Event {
  return { project, kind: "steps", record, request, story, at: AT };
}

/** This many events, told apart by their record id. */
function eventsOf(count: number): Event[] {
  return Array.from({ length: count }, (_, index) => addedEvent(index + 1, null, null));
}

describe("REQ-060/S-3 projectMarks and importEvents", () => {
  it("REQ-060/S-3/AC-1 each added record gives one event in id order, with the request and story of its target", () => {
    const targets: readonly (readonly [string | null, string | null, string | null])[] = [
      ["REQ-010/S-1", "REQ-010", "S-1"],
      ["REQ-010/S-12", "REQ-010", "S-12"],
      ["REQ-1010", "REQ-1010", null],
      [null, null, null],
      ["REQ-10", null, null],
      ["REQ-010/S-0", null, null],
      ["REQ-010/S-1/AC-2", null, null],
      ["a REQ-010", null, null],
      ["main", null, null],
    ];
    // The ids start at 8, so that an order of texts is not the order of numbers.
    const records = targets.map(([target], index) => added(index + 8, target));
    const events = targets.map(([, request, story], index) => addedEvent(index + 8, request, story));
    expect(change(HELD, { added: [...records].reverse() })).toEqual({ reset: false, events });

    // Both projects get records; only the mark of beta changed.
    const after = { ...HELD, checkouts: HELD.checkouts.map((checkout: Checkout) => (checkout.project === "beta" ? { ...checkout, mainCommit: "4".repeat(40) } : checkout)) };
    expect(change(after, { added: [added(21, "REQ-010", "beta"), added(20, null)] })).toEqual({
      reset: false,
      events: [addedEvent(20, null, null), addedEvent(21, "REQ-010", null, "beta"), copyEvent("beta")],
    });
  });

  it("REQ-060/S-3/AC-1 a changed main commit or sighting gives one copy event for its project only, in the order of the keys", () => {
    const reversed = { checkouts: [...HELD.checkouts].reverse(), sightings: [...HELD.sightings].reverse() };
    const marks = projectMarks(HELD);
    expect([...marks.keys()].sort()).toEqual(["alpha", "beta"]);
    expect([...projectMarks(reversed)].sort()).toEqual([...marks].sort());
    expect(change(reversed)).toEqual({ reset: false, events: [] });

    const moved = { ...HELD, checkouts: HELD.checkouts.map((checkout: Checkout) => (checkout.path === "/work/two" ? { ...checkout, mainCommit: "4".repeat(40) } : checkout)) };
    const changes: Readonly<Record<string, Marks>> = {
      "a main commit": moved,
      "an origin": withSighting({ origin: "main" }),
      "a line": withSighting({ line: 9 }),
      "a checkout": withSighting({ checkout: "/work/three" }),
      "a sighting less": { ...HELD, sightings: HELD.sightings.slice(1) },
    };
    for (const [name, after] of Object.entries(changes)) expect(change(after), name).toEqual({ reset: false, events: [copyEvent("alpha")] });

    const before = new Map([["gamma", "1"], ["beta", "1"], ["alpha", "1"]]);
    const after = new Map([["gamma", "2"], ["beta", "1"], ["alpha", "2"]]);
    expect(change(HELD, { before, after }).events).toEqual([copyEvent("alpha"), copyEvent("gamma")]);
  });

  it("REQ-060/S-3/AC-1 the first import and a new epoch give a reset and no event, whatever they change", () => {
    const after = withSighting({ origin: "main" });
    const input = { added: [added(1, "REQ-010/S-1")] };
    expect(change(after, input).events).toHaveLength(2);
    expect(change(after, { ...input, first: true })).toEqual({ reset: true, events: [] });
    expect(change(after, { ...input, newEpoch: true })).toEqual({ reset: true, events: [] });
  });
});

describe("REQ-060/S-3 numberEvents", () => {
  it("REQ-060/S-3/AC-2 the numbers follow the last one without a gap, and the newest 10,000 are kept", () => {
    const cases = [
      { last: 0, count: 1, dropThrough: 0 },
      { last: 0, count: 3, dropThrough: 0 },
      { last: 0, count: 10_002, dropThrough: 2 },
      { last: 9_999, count: 1, dropThrough: 0 },
      { last: 9_999, count: 3, dropThrough: 2 },
      { last: 9_999, count: 10_002, dropThrough: 10_001 },
      { last: 25_000, count: 1, dropThrough: 15_001 },
      { last: 25_000, count: 3, dropThrough: 15_003 },
      { last: 25_000, count: 10_002, dropThrough: 25_002 },
    ];
    for (const { last, count, dropThrough } of cases) {
      const events = eventsOf(count);
      const rows = events.map((event, index) => ({ ...event, n: last + index + 1 })).slice(-10_000);
      expect(numberEvents(last, { reset: false, events }), `${String(count)} after ${String(last)}`).toEqual({ last: last + count, dropThrough, rows });
    }
  });

  it("REQ-060/S-3/AC-2 a reset takes one number, has no row and drops every number", () => {
    for (const last of [0, 9_999, 25_000]) {
      expect(numberEvents(last, { reset: true, events: [] }), String(last)).toEqual({ last: last + 1, dropThrough: last + 1, rows: [] });
    }
  });

  it("REQ-060/S-3/AC-2 no event and no reset leaves the last number as it was", () => {
    for (const [last, dropThrough] of [[0, 0], [9_999, 0], [25_000, 15_000]] as const) {
      expect(numberEvents(last, { reset: false, events: [] }), String(last)).toEqual({ last, dropThrough, rows: [] });
    }
  });
});
