import { describe, expect, it } from "vitest";
import { readReview } from "../../../src/story/review.ts";

function invalid(...messages: string[]): { code: string; message: string; line: number }[] {
  return messages.map((message) => ({ code: "REVIEW_INVALID", message, line: 1 }));
}

function oneFinding(rows: readonly string[]): string {
  return ["format: 1", "findings:", ...rows.map((row, index) => (index === 0 ? "  - " : "    ") + row), ""].join("\n");
}

const PROOF = "proof: { command: c, output: o }";
const CRITERION_PROBLEM = "finding 1: `criterion` must be a full AC ID (REQ-<n>/S-<n>/AC-<n>)";
const RULE_PROBLEM = "finding 1: `rule` must be a rule ID such as CODE-002";

describe("REQ-018/S-5 the review file is validated field by field", () => {
  it("REQ-018/S-5/AC-1 a list, a plain text or invalid YAML is not a YAML mapping", () => {
    for (const text of ["- a\n", "text\n", "format: [\n"]) {
      const result = readReview(text);
      expect(result.findings).toBeUndefined();
      expect(result.problems).toEqual(invalid("the file is not a YAML mapping"));
    }
  });

  it("REQ-018/S-5/AC-1 a wrong format, an unknown key and findings that are not a list are named in order", () => {
    const result = readReview("format: 2\nextra: 1\nfindings: {}\n");
    expect(result.findings).toBeUndefined();
    expect(result.problems).toEqual(
      invalid("`format` must be 1", "unknown key `extra`", "`findings` must be a list"),
    );
  });

  it("REQ-018/S-5/AC-2 every invalid field of every finding is named with its exact message", () => {
    const text = [
      "format: 1",
      "findings:",
      "  - null",
      '  - title: "  "',
      "    severity: urgent",
      "    proof: run it",
      "  - title: 7",
      "    severity: low",
      "    criterion: REQ-1/S-1/AC-1x",
      "    rule: code-2",
      '    proof: { command: " ", output: 3, replay: yes }',
      "    note: extra",
      `  - title: "Wrong\\n## Rules\\n${"a".repeat(1000)}"`,
      `    detail: "\\e[2J${"b".repeat(2000)}"`,
      "    severity: low",
      "    rule: CODE-002",
      `    ${PROOF}`,
      '  - title: "one line\\u2028or two"',
      '    detail: " "',
      "    severity: low",
      "    rule: CODE-002",
      `    ${PROOF}`,
      "",
    ].join("\n");
    const result = readReview(text);
    expect(result.findings).toBeUndefined();
    expect(result.problems).toEqual(
      invalid(
        "finding 1: must be a mapping",
        "finding 2: `title` must be a non-empty text",
        "finding 2: `severity` must be `high`, `medium` or `low`",
        "finding 2: needs at least one of `criterion` and `rule`",
        "finding 2: `proof` must be a mapping with `command` and `output`",
        "finding 3: `title` must be a non-empty text",
        "finding 3: `criterion` must be a full AC ID (REQ-<n>/S-<n>/AC-<n>)",
        "finding 3: `rule` must be a rule ID such as CODE-002",
        "finding 3: `proof.command` must be a non-empty text",
        "finding 3: `proof.output` must be a text",
        "finding 3: unknown key `proof.replay`",
        "finding 3: unknown key `note`",
        "finding 4: `title` must be one line; put the rest in `detail`",
        "finding 4: `title` has 1015 characters; at most 1000 are allowed, put the rest in `detail`",
        "finding 4: `detail` must hold no control character but line breaks and tabs",
        "finding 4: `detail` has 2004 characters; at most 2000 are allowed",
        "finding 5: `title` must be one line; put the rest in `detail`",
        "finding 5: `detail` must be a non-empty text",
      ),
    );
  });

  it("REQ-018/S-5/AC-3 a criterion or a rule with text before or after the ID is refused", () => {
    for (const [criterion, rule] of [
      ["x REQ-1/S-1/AC-1", "X CODE-002"],
      ["REQ-1/S-1/AC-1x", "CODE-002 x"],
    ] as const) {
      const result = readReview(
        oneFinding(["title: t", "severity: low", `criterion: ${criterion}`, `rule: ${rule}`, PROOF]),
      );
      expect(result.findings).toBeUndefined();
      expect(result.problems).toEqual(invalid(CRITERION_PROBLEM, RULE_PROBLEM));
    }
  });

  it("REQ-018/S-5/AC-3 a finding without proof gives only the proof problem", () => {
    const result = readReview(oneFinding(["title: t", "severity: low", "criterion: REQ-1/S-1/AC-1"]));
    expect(result.findings).toBeUndefined();
    expect(result.problems).toEqual(
      invalid("finding 1: `proof` must be a mapping with `command` and `output`"),
    );
  });

  it("REQ-018/S-5/AC-4 a valid finding with multi-digit story and AC numbers keeps its criterion and rule", () => {
    const result = readReview(
      oneFinding([
        "title: t",
        "severity: low",
        "criterion: REQ-1/S-12/AC-10",
        "rule: CODE-002",
        'proof: { command: c, output: "" }',
      ]),
    );
    expect(result.problems).toEqual([]);
    expect(result.findings).toHaveLength(1);
    const found = result.findings?.[0];
    expect(found?.title).toBe("t");
    expect(found?.severity).toBe("low");
    expect(found?.criterion).toBe("REQ-1/S-12/AC-10");
    expect(found?.rule).toBe("CODE-002");
    expect(found?.proof).toEqual({ command: "c", output: "" });
    expect(found).not.toHaveProperty("detail");
    const [title, detail] = ["t".repeat(1000), `${"d".repeat(1990)}\n\ttwo`];
    const full = readReview(oneFinding([`title: ${title}`, `detail: ${JSON.stringify(detail)}`, "severity: low", "rule: CODE-002", PROOF]));
    expect(full.problems).toEqual([]);
    expect(full.findings?.[0]).toMatchObject({ title, detail });
  });
});
