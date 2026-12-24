import { describe, expect, it } from "vitest";
import { conform } from "../../../src/check/review-shape.ts";
import type { Problem } from "../../../src/spec/read.ts";
import { CRITERION, edited, HEAD, HEAD_LINE, reviewEnvelope, reviewSchema, STORY_FILE, TEST_FILE, validReview, type Json } from "../../support/review-file.ts";

const CODE = "REVIEW_SHAPE";

/** Each problem as its code, and the text that holds its place. */
function faults(schema: unknown, name: string, value: unknown): { readonly code: string; readonly text: string }[] {
  const result = conform(schema, name, value);
  return "problems" in result ? result.problems.map((item: Problem) => ({ code: item.code, text: `${item.path ?? ""} ${item.message}` })) : [];
}

function expectFault(schema: unknown, name: string, value: unknown, place: string): void {
  const found = faults(schema, name, value);
  expect([...new Set(found.map((item) => item.code))], place).toEqual([CODE]);
  expect(found.map((item) => item.text).join("\n"), place).toContain(place);
}

describe("REQ-068/S-1 conform", () => {
  it("REQ-068/S-1/AC-1 returns a valid file as it is, and gives each fault with its place", () => {
    const schema = reviewSchema();
    const valid = validReview();
    expect(conform(schema, "review", valid)).toEqual({ value: validReview() });

    const copies: readonly (readonly [path: string, next: unknown, place: string])[] = [
      ["verdict", "GO", "verdict"],
      ["findings[1].verdict", "GO", "findings[1]"],
      ["findings[1].title", undefined, "findings[1]"],
      ["findings[1].problem", "x".repeat(4001), "findings[1].problem"],
      ["findings[1].class", "typo", "findings[1].class"],
      ["findings[1].where[0].line", 0, "findings[1].where[0].line"],
      ["guarantees[0]", [], "guarantees[0]"],
    ];
    for (const [path, next, place] of copies) expectFault(schema, "review", edited(valid, path, next), place);
  });

  it("REQ-068/S-1/AC-1 accepts a text at its limit and refuses one character more", () => {
    const schema = reviewSchema();
    const facts = (length: number): Json => ({ format: 1, facts: [{ name: "checks", command: "gh pr checks", at: "2026-12-24T10:00:00Z", value: "x".repeat(length) }] });
    expect(faults(schema, "facts", facts(80_000))).toEqual([]);
    expectFault(schema, "facts", facts(80_001), "facts[0].value");

    const limits: readonly (readonly [path: string, limit: number])[] = [
      ["summary", 4000],
      ["files[0].path", 1000],
      ["findings[0].title", 160],
      ["findings[0].proof.command", 6000],
      ["findings[0].where[0].quote", 500],
    ];
    for (const [path, limit] of limits) {
      expect(faults(schema, "review", edited(validReview(), path, "x".repeat(limit))), path).toEqual([]);
      const [root = ""] = path.split(".");
      expectFault(schema, "review", edited(validReview(), path, "x".repeat(limit + 1)), root);
    }
  });

  it("REQ-068/S-1/AC-1 gives at most 30 problems", () => {
    const files = Array.from({ length: 40 }, () => ({ path: STORY_FILE, read: "skimmed" }));
    const found = faults(reviewSchema(), "review", edited(validReview(), "files", files));
    expect(found).toHaveLength(30);
    expect(new Set(found.map((item) => item.code))).toEqual(new Set([CODE]));
  });

  it("REQ-068/S-1/AC-1 refuses a schema with a keyword that it does not know", () => {
    const schema = reviewSchema();
    const definitions = (schema["$defs"] ?? schema["definitions"]) as Record<string, Json>;
    expect(Object.keys(definitions)).toEqual(expect.arrayContaining(["review", "facts", "answers", "envelope", "result", "record"]));
    const review = definitions["review"];
    if (review === undefined) throw new Error("the schema has no definition `review`");
    review["patternProperties"] = {};
    expectFault(schema, "review", validReview(), "patternProperties");
  });

  it("REQ-068/S-1/AC-1 has the shapes of an envelope, of answers and of a later round", () => {
    const schema = reviewSchema();
    const place = { file: TEST_FILE, line: 6, quote: HEAD_LINE };
    const print = "0d".repeat(32);
    const later: Json = {
      ...edited(edited(validReview(), "findings[0].origin", "this_round"), "files[0].earlier_note", "The note of round 1 was wrong."),
      rechecks: [
        { id: "R1-1", result: "closed", evidence: "An odd number is tried.", where: place },
        { id: "R1-2", result: "withdrawn", evidence: "The story said it.", proof: { command: "grep -q note docs/guide.md", exit: 0, output: "", breaks: "rm docs/guide.md" } },
      ],
      missed_low: [{ where: place, text: "A title is vague." }],
    };
    const answers: Json = {
      format: 1,
      answers: [
        { id: "R1-1", print, answer: "corrected", commit: HEAD, changed: "An odd number is tried.", test: TEST_FILE },
        { id: "R1-2", print, answer: "disputed", evidence: `${CRITERION} says it.` },
        { id: "R1-3", print, answer: "left", reason: "It is a matter of taste." },
      ],
    };
    const envelope = reviewEnvelope({ pr: 12, trial: false, round: 2, answers_sha256: print, previous: { head: HEAD, record_sha256: print } });
    for (const [name, value] of Object.entries({ review: later, answers, envelope })) expect(faults(schema, name, value), name).toEqual([]);

    expectFault(schema, "review", edited(later, "rechecks[0].result", "fixed"), "rechecks[0].result");
    expectFault(schema, "envelope", edited(envelope, "changed_files[1].kind", "test"), "changed_files[1].kind");
  });
});
