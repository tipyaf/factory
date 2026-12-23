import type { Problem } from "@factory/kernel/src/spec/read.ts";
import { describe, expect, it } from "vitest";
import { compareLines } from "../../../src/rules/compare.ts";

type Lines = Readonly<Record<string, readonly string[]>>;

// Without a digit, so that a number in a message is the number of lines.
const [A, B, C, D, E] = ["a", "b", "c", "d", "e"].map((letter) => letter.repeat(64)) as [string, string, string, string, string];
// The lines are not in order: the first one in order is not the first one given.
const SOURCES: Lines = { "alpha/steps": [C, B, A], "alpha/runs": [D], "beta/steps": [A] };

function setsOf(lines: Lines): ReadonlyMap<string, ReadonlySet<string>> {
  return new Map(Object.entries(lines).map(([key, hashes]) => [key, new Set(hashes)]));
}

function compare(exported: Lines, sources = SOURCES): Problem[] {
  return [...compareLines(setsOf(exported), setsOf(sources))];
}

function codesOf(problems: readonly Problem[]): string[] {
  return problems.map((problem) => problem.code).sort();
}

describe("REQ-059/S-5 compareLines", () => {
  it("REQ-059/S-5/AC-1 equal sets of two projects give no problem, whatever their order", () => {
    expect(compare({ "beta/steps": [A], "alpha/runs": [D], "alpha/steps": [A, B, C] })).toEqual([]);
  });

  it("REQ-059/S-5/AC-1 lacking, extra and moved lines are named by project and kind, with their number and the first SHA-256", () => {
    const lacking = compare({ ...SOURCES, "alpha/steps": [A] });
    expect(codesOf(lacking)).toEqual(["EXPORT_LINE_MISSING"]);
    expect(lacking[0]?.message).toMatch(/\b2\b/);
    expect(lacking[0]?.message).toContain(B);
    expect(lacking[0]?.message).not.toContain(C);

    const extra = compare({ ...SOURCES, "alpha/runs": [E, D] });
    expect(codesOf(extra)).toEqual(["EXPORT_LINE_EXTRA"]);
    expect(extra[0]?.message).toMatch(/\b1\b/);
    expect(extra[0]?.message).toContain(E);

    const moved = compare({ "alpha/steps": [B, A], "alpha/runs": [D], "beta/steps": [A, C] });
    expect(codesOf(moved)).toEqual(["EXPORT_LINE_EXTRA", "EXPORT_LINE_MISSING"]);
    for (const [code, key] of [["EXPORT_LINE_MISSING", "alpha/steps"], ["EXPORT_LINE_EXTRA", "beta/steps"]] as const) {
      const problem = moved.find((one) => one.code === code);
      expect(problem?.message, code).toContain(C);
      expect(`${problem?.path ?? ""} ${problem?.message ?? ""}`, code).toContain(key);
    }
  });

  it("REQ-059/S-5/AC-1 a side with no line is EXPORT_EMPTY, also when both are empty", () => {
    // A kind that is present with no line holds no line either.
    for (const empty of [{}, { "alpha/steps": [] }]) {
      expect(new Set(codesOf(compare(empty, {})))).toEqual(new Set(["EXPORT_EMPTY"]));
      expect(codesOf(compare(empty))).toContain("EXPORT_EMPTY");
      expect(codesOf(compare(SOURCES, empty))).toContain("EXPORT_EMPTY");
    }
  });
});
