import { describe, expect, it } from "vitest";
import { readReview } from "../../../src/story/review.ts";

interface Entry {
  readonly title: string;
  readonly severity: string;
  readonly criterion?: string;
  readonly rule?: string;
}

function finding(entry: Entry): string[] {
  const rows = [`  - title: ${entry.title}`, `    severity: ${entry.severity}`];
  if (entry.criterion !== undefined) rows.push(`    criterion: ${entry.criterion}`);
  if (entry.rule !== undefined) rows.push(`    rule: ${entry.rule}`);
  rows.push("    proof:", "      command: node main.ts story retry REQ-010/S-1", "      output: |", "        done", "");
  return rows;
}

function review(entries: readonly Entry[]): string {
  return ["format: 1", "findings:", ...entries.flatMap(finding), ""].join("\n");
}

function numbered(count: number): Entry[] {
  return Array.from({ length: count }, (_, index) => ({
    title: "Finding " + String(index + 1),
    severity: "medium",
    criterion: "REQ-010/S-1/AC-1",
  }));
}

describe("REQ-011/S-1 read the review file", () => {
  it("REQ-011/S-1/AC-1 returns the findings most severe first, file order within a severity", () => {
    const result = readReview(
      review([
        { title: "Low one", severity: "low", rule: "CODE-002" },
        { title: "High one", severity: "high", criterion: "REQ-010/S-1/AC-2" },
        { title: "Medium one", severity: "medium", criterion: "REQ-010/S-1/AC-1", rule: "TST-004" },
        { title: "High two", severity: "high", rule: "CODE-004" },
      ]),
    );
    expect(result.problems).toEqual([]);
    expect(result.findings?.map((item) => [item.title, item.severity])).toEqual([
      ["High one", "high"],
      ["High two", "high"],
      ["Medium one", "medium"],
      ["Low one", "low"],
    ]);
    expect(result.findings?.[0]?.criterion).toBe("REQ-010/S-1/AC-2");
    expect(result.findings?.[0]?.proof.command).toBe("node main.ts story retry REQ-010/S-1");
  });

  it("REQ-011/S-1/AC-1 an empty list of findings is valid", () => {
    const result = readReview("format: 1\nfindings: []\n");
    expect(result.problems).toEqual([]);
    expect(result.findings).toEqual([]);
  });

  it("REQ-011/S-1/AC-2 names finding 2 for its severity and its missing criterion or rule", () => {
    const result = readReview(
      review([
        { title: "Fine", severity: "low", rule: "CODE-002" },
        { title: "Broken", severity: "urgent" },
      ]),
    );
    expect(result.findings).toBeUndefined();
    expect(result.problems).toHaveLength(2);
    for (const problem of result.problems) {
      expect(problem.code).toBe("REVIEW_INVALID");
      expect(problem.message).toMatch(/\b2\b/);
    }
    expect(result.problems.some((problem) => problem.message.includes("severity"))).toBe(true);
    expect(result.problems.some((problem) => problem.message.includes("criterion") && problem.message.includes("rule"))).toBe(true);
  });

  it("REQ-011/S-1/AC-3 refuses 9 findings with one problem giving the count", () => {
    const result = readReview(review(numbered(9)));
    expect(result.findings).toBeUndefined();
    expect(result.problems).toHaveLength(1);
    expect(result.problems[0]?.code).toBe("REVIEW_INVALID");
    expect(result.problems[0]?.message).toMatch(/\b9\b/);
  });

  it("REQ-011/S-1/AC-3 accepts exactly 8 findings", () => {
    const result = readReview(review(numbered(8)));
    expect(result.problems).toEqual([]);
    expect(result.findings).toHaveLength(8);
  });
});
