import { describe, expect, it } from "vitest";
import { compareCopies } from "../../../../../scripts/copies.ts";

const list = (fingerprints: Record<string, number>): string => JSON.stringify({ version: 2, fingerprints });

describe("REQ-067 the list of copied code", () => {
  it("names a new copy, a copy made once more and an entry that matches nothing", () => {
    expect(compareCopies(list({ a: 1, b: 1, c: 1 }), list({ a: 1, b: 2, d: 1 }))).toEqual({ added: ["b", "d"], stale: ["c"], known: 3 });
  });

  it("accepts equal lists, empty ones included", () => {
    expect(compareCopies(list({ a: 2 }), list({ a: 2 }))).toEqual({ added: [], stale: [], known: 1 });
    expect(compareCopies(list({}), list({}))).toEqual({ added: [], stale: [], known: 0 });
  });

  it("refuses a missing list and one in another form", () => {
    expect(compareCopies(undefined, list({}))).toEqual({ problem: "the list is missing" });
    expect(compareCopies("{}", list({}))).toEqual({ problem: "the committed list does not have the form of jscpd" });
    expect(compareCopies(list({}), "no")).toEqual({ problem: "the new list does not have the form of jscpd" });
  });
});
