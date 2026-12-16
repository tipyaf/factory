import { describe, expect, it } from "vitest";
import { readDispute, readRuling } from "../../../src/story/dispute.ts";

function lines(...rows: readonly string[]): string {
  return [...rows, ""].join("\n");
}

function namesEach(problems: readonly { code: string; message: string }[], code: string, keys: readonly string[]): void {
  expect(problems).toHaveLength(keys.length);
  for (const problem of problems) expect(problem.code).toBe(code);
  for (const key of keys) expect(problems.some((problem) => problem.message.includes(key))).toBe(true);
}

describe("REQ-009/S-1 dispute and ruling files", () => {
  it("REQ-009/S-1/AC-1 reads the five values of a valid dispute", () => {
    const text = lines(
      "format: 1",
      "test: packages/kernel/test/unit/story/retry.test.ts",
      'title: "REQ-010/S-1/AC-2 halves"',
      "criterion: REQ-010/S-1/AC-2",
      "claim: The AC expects the reason trimmed; the test expects it unchanged.",
      "evidence: |",
      '  expected "  playbook fixed " to be "playbook fixed"',
    );
    const result = readDispute(text);
    expect(result.problems).toEqual([]);
    expect(result.dispute).toEqual({
      test: "packages/kernel/test/unit/story/retry.test.ts",
      title: "REQ-010/S-1/AC-2 halves",
      criterion: "REQ-010/S-1/AC-2",
      claim: "The AC expects the reason trimmed; the test expects it unchanged.",
      evidence: 'expected "  playbook fixed " to be "playbook fixed"\n',
    });
  });

  it("REQ-009/S-1/AC-2 names a missing claim, a partial criterion and an extra key", () => {
    const text = lines(
      "format: 1",
      "test: packages/kernel/test/unit/story/retry.test.ts",
      'title: "REQ-010/S-1/AC-2 halves"',
      "criterion: AC-2",
      "evidence: expected 1 to be 2",
      "fix: trim the reason",
    );
    const result = readDispute(text);
    expect(result.dispute).toBeUndefined();
    namesEach(result.problems, "DISPUTE_INVALID", ["claim", "criterion", "fix"]);
  });

  it("REQ-009/S-1/AC-2 refuses a text that is not a mapping, another format and an empty value", () => {
    for (const text of ["- a\n- b\n", "plain text\n", ""]) {
      const result = readDispute(text);
      expect(result.dispute).toBeUndefined();
      expect(result.problems.length).toBeGreaterThan(0);
      for (const problem of result.problems) expect(problem.code).toBe("DISPUTE_INVALID");
    }
    const filled = [
      "test: a.test.ts",
      'title: "REQ-010/S-1/AC-2 halves"',
      "criterion: REQ-010/S-1/AC-2",
      "evidence: expected 1 to be 2",
    ];
    const other = readDispute(lines("format: 2", ...filled, "claim: wrong"));
    namesEach(other.problems, "DISPUTE_INVALID", ["format"]);
    const empty = readDispute(lines("format: 1", ...filled, 'claim: ""'));
    namesEach(empty.problems, "DISPUTE_INVALID", ["claim"]);
    const notText = readDispute(lines("format: 1", ...filled, "claim: 42"));
    namesEach(notText.problems, "DISPUTE_INVALID", ["claim"]);
  });

  it("REQ-009/S-1/AC-3 reads an accepted ruling and its reason", () => {
    const result = readRuling(lines("format: 1", "verdict: accepted", "reason: The AC says the reason is trimmed."));
    expect(result.problems).toEqual([]);
    expect(result.ruling).toEqual({ verdict: "accepted", reason: "The AC says the reason is trimmed." });
    const rejected = readRuling(lines("format: 1", "verdict: rejected", "reason: The test follows the AC."));
    expect(rejected.ruling).toEqual({ verdict: "rejected", reason: "The test follows the AC." });
  });

  it("REQ-009/S-1/AC-3 refuses a verdict other than accepted or rejected", () => {
    const result = readRuling(lines("format: 1", "verdict: maybe", "reason: Unsure."));
    expect(result.ruling).toBeUndefined();
    namesEach(result.problems, "RULING_INVALID", ["verdict"]);
    const extra = readRuling(lines("format: 1", "verdict: accepted", "fix: yes"));
    expect(extra.ruling).toBeUndefined();
    namesEach(extra.problems, "RULING_INVALID", ["reason", "fix"]);
  });
});

const BAD_YAML = lines(
  "format: 1",
  "test: packages/kernel/test/unit/story/retry.test.ts",
  "title: the test: halves",
  "criterion: REQ-010/S-1/AC-2",
  "claim: The AC expects the total halved.",
  "evidence: expected 4 to be 2",
);

function withCriterion(criterion: string): string {
  return lines(
    "format: 1",
    "test: packages/kernel/test/unit/story/retry.test.ts",
    'title: "REQ-010/S-1/AC-2 halves"',
    `criterion: ${JSON.stringify(criterion)}`,
    'claim: "The AC expects the total halved."',
    'evidence: "expected 4 to be 2"',
  );
}

const NOT_FULL_ID = "`criterion` must be a full AC ID (REQ-<n>/S-<n>/AC-<n>)";

describe("REQ-041/S-1 the dispute reader", () => {
  it("REQ-041/S-1/AC-1 names the line and column of a YAML error, and a list stays not a mapping", () => {
    const bad = readDispute(BAD_YAML);
    expect(bad.dispute).toBeUndefined();
    expect(bad.problems).toHaveLength(1);
    expect(bad.problems[0]?.code).toBe("DISPUTE_INVALID");
    expect(bad.problems[0]?.message.startsWith("the file is not valid YAML at line 3, column")).toBe(true);
    const list = readDispute("- a list\n");
    expect(list.dispute).toBeUndefined();
    expect(list.problems).toHaveLength(1);
    expect(list.problems[0]?.code).toBe("DISPUTE_INVALID");
    expect(list.problems[0]?.message).toBe("the file is not a YAML mapping");
  });

  it("REQ-041/S-1/AC-1 keeps the AC ID of a criterion followed by words, and refuses one that does not start with a whole ID", () => {
    const words = readDispute(withCriterion("REQ-010/S-1/AC-2 — halves the total"));
    expect(words.problems).toEqual([]);
    expect(words.dispute?.criterion).toBe("REQ-010/S-1/AC-2");
    for (const criterion of ["the AC-2 test", "REQ-010/S-1/AC-2x", " REQ-010/S-1/AC-2", "\nREQ-010/S-1/AC-2 halves"]) {
      const refused = readDispute(withCriterion(criterion));
      expect(refused.dispute, criterion).toBeUndefined();
      expect(refused.problems.map(({ code, message }) => ({ code, message })), criterion).toEqual([{ code: "DISPUTE_INVALID", message: NOT_FULL_ID }]);
    }
  });

  it("REQ-041/S-1/AC-1 each listed separator after the AC ID is accepted", () => {
    for (const criterion of ["REQ-010/S-1/AC-2: halves", "REQ-010/S-1/AC-2, halves", "REQ-010/S-1/AC-2; halves", "REQ-010/S-1/AC-2. halves", "REQ-010/S-1/AC-2 - halves", "REQ-010/S-1/AC-2-halves", "REQ-010/S-1/AC-2—halves", "REQ-010/S-1/AC-2(halves)"]) {
      const result = readDispute(withCriterion(criterion));
      expect(result.problems, criterion).toEqual([]);
      expect(result.dispute?.criterion, criterion).toBe("REQ-010/S-1/AC-2");
    }
  });
});
