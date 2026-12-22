import { describe, expect, it } from "vitest";
import { applyReach, pairOf, parseReachArgs, reachProblem } from "../../../src/check/box-reach.ts";

/** The codes found anywhere in `value`, in order. */
function codesIn(value: unknown): string[] {
  return [...JSON.stringify(value).matchAll(/"code":"([A-Z_]+)"/g)].map((match) => match[1] ?? "");
}

/** The verb and the pair of a parsed result; undefined fields when it is a usage problem. */
function verbOf(result: unknown): { verb: unknown; pair: unknown } {
  if (typeof result === "object" && result !== null && "verb" in result) {
    return { verb: result.verb, pair: "pair" in result ? result.pair : undefined };
  }
  return { verb: undefined, pair: undefined };
}

describe("reachProblem", () => {
  it("REQ-051/S-3/AC-1 an exact IPv4 address and port passes", () => {
    for (const pair of ["10.0.0.5:5432", "192.168.5.2:11434", "8.8.8.8:65535"]) {
      expect({ pair, problem: reachProblem(pair) ?? undefined }).toEqual({ pair, problem: undefined });
    }
  });

  it("REQ-051/S-3/AC-1 names, ranges, bad ports, leading zeros, IPv6 and reserved ranges give BOX_REACH_INVALID", () => {
    const refused = [
      "db.local:5432",
      "10.0.0.0/24:80",
      "10.0.0.5:0",
      "10.0.0.5:65536",
      "10.0.0.05:80",
      "256.1.1.1:80",
      "10.0.0.5",
      "[::1]:80",
      "0.0.0.0:80",
      "127.0.0.1:80",
      "169.254.169.254:80",
      "224.0.0.1:80",
      "10.0.0.5:80 # x",
    ];
    for (const pair of refused) {
      expect({ pair, codes: codesIn(reachProblem(pair)) }).toEqual({ pair, codes: ["BOX_REACH_INVALID"] });
    }
  });
});

const TEXT = "# keep\n10.0.0.1:1 # db\n\n10.0.0.2:2\n10.0.0.1:1\n";

describe("parseReachArgs", () => {
  it("REQ-051/S-3/AC-5 list, add and remove give their verb and the pair as given", () => {
    expect(verbOf(parseReachArgs(["list"])).verb).toBe("list");
    expect(verbOf(parseReachArgs(["add", "10.0.0.3:3"]))).toEqual({ verb: "add", pair: "10.0.0.3:3" });
    expect(verbOf(parseReachArgs(["remove", "bad"]))).toEqual({ verb: "remove", pair: "bad" });
  });

  it("REQ-051/S-3/AC-5 no verb, an unknown verb, list with an argument, a missing or extra pair is a usage problem", () => {
    const cases: string[][] = [[], ["list", "x"], ["show"], ["add"], ["add", "a", "b"]];
    for (const args of cases) {
      const result: unknown = parseReachArgs(args);
      expect({ args, verb: verbOf(result).verb }).toEqual({ args, verb: undefined });
      expect(codesIn(result).length).toBeGreaterThan(0);
    }
  });
});

describe("pairOf and applyReach", () => {
  it("REQ-051/S-3/AC-5 the pair of a line is its text before #, trimmed; add appends a new pair and keeps a present one", () => {
    expect(pairOf("  10.0.0.1:1 # db ")).toBe("10.0.0.1:1");
    const present = applyReach(TEXT, "add", "10.0.0.2:2");
    expect(present.text).toBe(TEXT);
    expect(present.changed).toBe(false);
    const added = applyReach(TEXT, "add", "10.0.0.3:3");
    expect(added.text).toBe(`${TEXT}10.0.0.3:3\n`);
    expect(added.changed).toBe(true);
    expect(codesIn(added.problem)).toEqual([]);
  });

  it("REQ-051/S-3/AC-5 remove drops every line with that pair and keeps the rest; an absent pair gives BOX_REACH_ABSENT", () => {
    const removed = applyReach(TEXT, "remove", "10.0.0.1:1");
    expect(removed.text).toBe("# keep\n\n10.0.0.2:2\n");
    expect(removed.changed).toBe(true);
    const absent = applyReach(TEXT, "remove", "10.0.0.9:9");
    expect(absent.text).toBe(TEXT);
    expect(absent.changed).toBe(false);
    expect(codesIn(absent.problem)).toEqual(["BOX_REACH_ABSENT"]);
  });
});
