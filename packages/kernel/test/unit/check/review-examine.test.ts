import { describe, expect, it } from "vitest";
import { examine } from "../../../src/check/review-examine.ts";
import type { Problem } from "../../../src/spec/read.ts";
import {
  cleanReview,
  CRITERION,
  edited,
  HEAD,
  HEAD_LINE,
  incompleteReview,
  readText,
  reviewEnvelope,
  STORY_FILE,
  TEST_FILE,
  validReview,
  type Json,
} from "../../support/review-file.ts";

type Input = Parameters<typeof examine>[0];

function examined(review: Json, changes: Json = {}): ReturnType<typeof examine> {
  const input: object = { envelope: reviewEnvelope(), review, previous: [], answers: null, read: readText, ...changes };
  return examine(input as Input);
}

/** The codes of the problems, each once. */
function codes(review: Json, changes: Json = {}): string[] {
  return [...new Set(examined(review, changes).problems.map((item: Problem) => item.code))];
}

/** One fault: its name, the place that changes in the valid review, the new value, and the code. */
type Fault = readonly [name: string, path: string, next: unknown, code: string];

function expectFaults(faults: readonly Fault[]): void {
  for (const [name, path, next, code] of faults) expect(codes(edited(validReview(), path, next)), name).toEqual([code]);
}

const [FIRST_FILE, SECOND_FILE] = validReview()["files"] as [Json, Json];
const [FIRST_PROOF] = validReview()["test_proofs"] as [Json];

describe("REQ-068/S-1 examine", () => {
  it("REQ-068/S-1/AC-2 gives the open findings of a valid review and no problem", () => {
    const review = validReview();
    const { problems, open } = examined(review);
    expect(problems).toEqual([]);
    const [medium, low] = review["findings"] as Json[];
    expect([...open]).toEqual([
      ["R1-1", { finding: medium, since: 1, result: "new" }],
      ["R1-2", { finding: low, since: 1, result: "new" }],
    ]);
  });

  it("REQ-068/S-1/AC-2 refuses a file that proves nothing, with one code for each fault", () => {
    expectFaults([
      ["a file left out", "files", [SECOND_FILE], "REVIEW_FILES"],
      ["a file listed twice", "files", [FIRST_FILE, FIRST_FILE, SECOND_FILE], "REVIEW_FILES"],
      ["a guarantee without an input tried", "guarantees[0].tried", [], "REVIEW_GUARANTEE"],
      ["a target left out", "test_proofs", [FIRST_PROOF], "REVIEW_TARGET"],
      ["a target caught by a criterion", "test_proofs[0].caught_by", { criterion: CRITERION }, "REVIEW_TARGET"],
      ["a quote on another line", "findings[0].where[0].line", 2, "REVIEW_QUOTE"],
      ["a proof that exits 0", "findings[0].proof.exit", 0, "REVIEW_PROOF"],
      ["a proof without harmless", "findings[0].proof.harmless", undefined, "REVIEW_PROOF"],
      ["a claim that holds without evidence", "claims[0].evidence", undefined, "REVIEW_CLAIM"],
      ["a whole on a file that has lines", "findings[0].where[0]", { file: TEST_FILE, whole: true }, "REVIEW_QUOTE"],
      ["a security finding set to low", "findings[1].class", "fail-open", "REVIEW_SEVERITY"],
      ["an origin", "findings[0].origin", "this_round", "REVIEW_ROUND"],
      ["a missing test without a criterion or a rule", "findings[0].criterion", undefined, "REVIEW_SEVERITY"],
    ]);

    const moved = examined(edited(validReview(), "findings[0].where[0].line", 2));
    expect(moved.problems.map((item: Problem) => item.message).join("\n")).toMatch(/\b6\b/);
  });

  it("REQ-068/S-1/AC-2 refuses each way around a rule, and accepts its boundary", () => {
    const commands = ["cat /tmp/x", "ls /private/x", "ls /home/ada", "ls /Users/ada", "cat ../input/change.diff", "ls ../repo", "ls ../installed"];
    // The path is glued to an option, or spelled with two slashes.
    const spelled = ["grep -f/tmp/words src/a.ts", "git -C/Users/ada/repo status", "cat ..//input/facts.json"];
    expectFaults([
      ...["guard-bypass", "private-data", "wider-access", "supply-chain"].map((name): Fault => [name, "findings[1].class", name, "REVIEW_SEVERITY"]),
      ...[...commands, ...spelled].map((command): Fault => [command, "findings[0].proof.command", command, "REVIEW_PROOF"]),
      ...[124, 126, 127, 129].map((exit): Fault => [`exit ${String(exit)}`, "findings[0].proof.exit", exit, "REVIEW_PROOF"]),
      ["a file that is not to cover", "files", [FIRST_FILE, SECOND_FILE, { ...FIRST_FILE, path: "docs/other.md" }], "REVIEW_FILES"],
      ["reported without a finding", "files[0].result", "reported", "REVIEW_FILES"],
      ["no_defect with a finding", "files[1].result", "no_defect", "REVIEW_FILES"],
      ["not reviewed without a reason", "files[0]", { path: STORY_FILE, read: "not_reviewed" }, "REVIEW_FILES"],
      ["reviewed without a result", "files[0].result", undefined, "REVIEW_FILES"],
      ["something seen that is not said", "files[0].result", "seen_not_reported", "REVIEW_FILES"],
      ["no guarantee", "guarantees", [], "REVIEW_GUARANTEE"],
      ["a test that is not there", "test_proofs[0].caught_by", { test: "packages/kernel/test/unit/none.test.ts" }, "REVIEW_TARGET"],
      ["a finding that is not there", "test_proofs[0].caught_by", { finding: "R1-9" }, "REVIEW_TARGET"],
      ["seven characters of a line", "findings[0].where[0].quote", "half(4)", "REVIEW_QUOTE"],
      ["a refuted claim without a finding", "claims[2].finding", undefined, "REVIEW_CLAIM"],
      ["a number left out", "findings[1].id", "R1-3", "REVIEW_ID"],
      ["rechecks", "rechecks", [], "REVIEW_ROUND"],
      ["missed_low", "missed_low", [], "REVIEW_ROUND"],
      ["an earlier note", "files[0].earlier_note", "It was wrong.", "REVIEW_ROUND"],
    ]);

    const accepted: readonly (readonly [path: string, next: unknown])[] = [
      ["findings[0].where[0].quote", "(half(4)"],
      ["findings[0].where[0]", { file: TEST_FILE, line: 8, quote: "});" }],
      ["findings[0].proof.exit", 128],
      ["findings[0].proof.command", "grep -q half src/tmp/words.ts"],
    ];
    for (const [path, next] of accepted) expect(codes(edited(validReview(), path, next)), JSON.stringify(next)).toEqual([]);

    // The story is new: the merge base has no such file.
    const added = edited(edited(validReview(), "findings[1].where[0]", { file: STORY_FILE, whole: true, version: "base" }), "files[0].result", "reported");
    const read = (version: string, file: string): readonly string[] | undefined => (version === "base" && file === STORY_FILE ? undefined : readText(version, file));
    expect(codes(added, { read })).toEqual([]);

    // In a review of documents a criterion may catch its own target, and no other.
    const envelope = reviewEnvelope({ review_kind: "documents" });
    const caught = (criterion: string): Json => edited(validReview(), "test_proofs[0].caught_by", { criterion });
    expect(codes(caught(CRITERION), { envelope })).toEqual([]);
    expect(codes(caught("REQ-010/S-1/AC-1"), { envelope })).toEqual(["REVIEW_TARGET"]);
  });

  it("REQ-068/S-1/AC-2 lets an incomplete review leave out its guarantees and targets, and checks what is there", () => {
    expect(examined(incompleteReview()).problems).toEqual([]);
    expect(codes(edited(incompleteReview(), "claims", [{ claim: "Two files change.", result: "holds" }]))).toEqual(["REVIEW_CLAIM"]);

    // State records alone: nothing to cover, so the review is complete and needs a guarantee.
    const envelope = reviewEnvelope({ changed_files: [], files_to_cover: [], targets: [], review_kind: "documents" });
    const records = edited(edited(cleanReview(), "files", []), "test_proofs", []);
    expect(codes(records, { envelope })).toEqual([]);
    expect(codes(edited(records, "guarantees", []), { envelope })).toEqual(["REVIEW_GUARANTEE"]);
  });

  it("REQ-068/S-1/AC-2 refuses a later round, an earlier record and an answer", () => {
    const review = cleanReview();
    const record = { format: 1, envelope: reviewEnvelope(), review, open: [], result: {}, seen: { finished: true, not_seen: [], not_displayed: [] }, made_by: "hand" };
    const answers = { format: 1, answers: [{ id: "R1-1", print: "0d".repeat(32), answer: "corrected", commit: HEAD, changed: HEAD_LINE }] };
    for (const changes of [{ envelope: reviewEnvelope({ round: 2 }) }, { previous: [record] }, { answers }]) {
      expect(codes(review, changes), Object.keys(changes).join()).toContain("REVIEW_ROUND");
    }
  });
});
