import { describe, expect, it } from "vitest";
import { examine } from "../../../src/check/review-examine.ts";
import type { Problem } from "../../../src/spec/read.ts";
import {
  cleanReview,
  CRITERION,
  edited,
  goResult,
  HEAD_LINE,
  incompleteReview,
  readText,
  reviewEnvelope,
  reviewRecord,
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

function expectFaults(faults: readonly Fault[], review: Json = validReview(), changes: Json = {}): void {
  for (const [name, path, next, code] of faults) expect(codes(edited(review, path, next), changes), name).toEqual([code]);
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
});

/** The heads of round 1 and round 2, when a later round reads another one. */
const [FIRST_HEAD, SECOND_HEAD] = ["d4".repeat(20), "e5".repeat(20)];
const OTHER_FILE = "docs/other.md";
const OTHER_LINE = "The half of a number.";

/** The envelope of a later round, on `HEAD` unless `changes` says another head. */
function laterEnvelope(round: number, changes: Json = {}): Json {
  const previous = { head: round === 2 ? FIRST_HEAD : SECOND_HEAD, record_sha256: "0e".repeat(32) };
  return reviewEnvelope({ round, answers_sha256: "0f".repeat(32), previous, ...changes });
}

describe("REQ-068/S-3 examine in a later round", () => {
  const [MEDIUM, LOW] = validReview()["findings"] as [Json, Json];
  const HIGH: Json = { ...MEDIUM, id: "R1-2", severity: "high", class: "wrong-logic" };
  const LEFT: Json = { ...LOW, id: "R1-3" };
  const EARLIER = [MEDIUM, HIGH, LEFT];
  const FIRST_RECORD = reviewRecord({
    envelope: reviewEnvelope({ head: FIRST_HEAD }),
    review: { ...validReview(), findings: EARLIER },
    open: EARLIER.map((finding) => ({ finding, since: 1, result: "new" })),
    result: goResult({ verdict: "NO-GO", blocking: ["R1-2"], to_settle: ["R1-1"], low: ["R1-3"] }),
  });
  const print = "0d".repeat(32);
  const ANSWERS: Json = {
    format: 1,
    answers: [
      { id: "R1-1", print, answer: "corrected", commit: SECOND_HEAD, changed: "An odd number is tried." },
      { id: "R1-2", print, answer: "disputed", evidence: "The callers give even numbers only." },
      { id: "R1-3", print, answer: "left", reason: "The next story says it." },
    ],
  };
  const PROOF: Json = { command: `grep -q "half(4)" ${TEST_FILE}`, exit: 0, output: "", breaks: `echo "" > ${TEST_FILE}` };
  const PLACE: Json = { file: TEST_FILE, line: 6, quote: HEAD_LINE };
  const CLOSED: Json = { id: "R1-1", result: "closed", evidence: "The test tries it.", where: PLACE, proof: PROOF };
  const STANDS: Json = { id: "R1-2", result: "stands", evidence: "A caller gives 3." };
  const NEW: Json = { ...MEDIUM, id: "R2-1", origin: "this_round" };
  const ROUND_2: Json = { envelope: laterEnvelope(2), previous: [FIRST_RECORD], answers: ANSWERS };

  /** A valid review of round 2: `R1-1` closed, `R1-2` that stands, `R1-3` left, and a new finding on `TEST_FILE`. */
  const laterReview = (): Json => ({ ...edited(cleanReview(), "files[1].result", "reported"), findings: [NEW], rechecks: [CLOSED, STANDS], missed_low: [] });

  /** The ids still open and the round where each was written, after a review without a problem. */
  function stillOpen(review: Json, changes: Json = ROUND_2): Record<string, number> {
    const { problems, open } = examined(review, changes);
    expect(problems).toEqual([]);
    return Object.fromEntries([...open].map(([id, item]) => [id, item.since]));
  }

  it("REQ-068/S-3/AC-2 leaves open each earlier finding that is not closed or withdrawn, with its round", () => {
    const { problems, open } = examined(laterReview(), ROUND_2);
    expect(problems).toEqual([]);
    expect([...open.keys()].sort()).toEqual(["R1-2", "R1-3", "R2-1"]);
    expect(open.get("R1-2")).toEqual({ finding: HIGH, since: 1, result: "stands" });
    expect(open.get("R2-1")).toEqual({ finding: NEW, since: 2, result: "new" });
    expect([open.get("R1-3")?.finding, open.get("R1-3")?.since]).toEqual([LEFT, 1]);

    // The correction removed a file that round 1 had added: it is there in no version.
    const removed = "docs/removed.md";
    const { changed_files, files_to_cover } = reviewEnvelope() as { changed_files: Json[]; files_to_cover: string[] };
    const envelope = laterEnvelope(2, { changed_files: [...changed_files, { path: removed, kind: "document", change: "reverted" }], files_to_cover: [...files_to_cover, removed] });
    const files = [...(laterReview()["files"] as Json[]), { path: removed, read: "reviewed", result: "no_defect" }];
    const whole = { ...laterReview(), files, rechecks: [{ id: "R1-1", result: "closed", evidence: "The file is gone.", where: { file: removed, whole: true } }, STANDS] };
    expect(stillOpen(whole, { ...ROUND_2, envelope })).toEqual({ "R1-2": 1, "R1-3": 1, "R2-1": 2 });

    const withdrawn = edited(laterReview(), "rechecks[1]", { id: "R1-2", result: "withdrawn", evidence: "No caller gives 3.", proof: PROOF });
    expect(stillOpen(withdrawn)).toEqual({ "R1-3": 1, "R2-1": 2 });
    for (const [index, id, result] of [
      [0, "R1-1", "open"],
      [1, "R1-2", "cannot_tell"],
    ] as const) {
      const review = edited(laterReview(), `rechecks[${String(index)}]`, { id, result, evidence: "It was tried." });
      expect(examined(review, ROUND_2).open.get(id)?.result, id).toBe(result);
      expect(stillOpen(review), id).toHaveProperty(id, 1);
    }
  });

  it("REQ-068/S-3/AC-2 refuses a recheck that is missing, that does not fit its answer or that proves nothing", () => {
    const recheck = (id: string, result: string): Json => ({ id, result, evidence: "It was tried.", where: PLACE, proof: PROOF });
    expectFaults(
      [
        ["a corrected finding without a recheck", "rechecks", [STANDS], "REVIEW_RECHECK"],
        ["a disputed finding without a recheck", "rechecks", [CLOSED], "REVIEW_RECHECK"],
        ["two rechecks of a finding", "rechecks", [CLOSED, CLOSED, STANDS], "REVIEW_RECHECK"],
        ["a recheck of a finding that was left", "rechecks", [CLOSED, STANDS, recheck("R1-3", "closed")], "REVIEW_RECHECK"],
        ["a recheck of no finding", "rechecks", [CLOSED, STANDS, recheck("R1-9", "closed")], "REVIEW_RECHECK"],
        ...["withdrawn", "stands", "cannot_tell"].map((result): Fault => [`corrected, ${result}`, "rechecks[0]", recheck("R1-1", result), "REVIEW_RECHECK"]),
        ...["closed", "open"].map((result): Fault => [`disputed, ${result}`, "rechecks[1]", recheck("R1-2", result), "REVIEW_RECHECK"]),
        ["closed without a proof or a place", "rechecks[0]", { id: "R1-1", result: "closed", evidence: "It is gone." }, "REVIEW_RECHECK"],
        ["closed by a place of the base", "rechecks[0]", { id: "R1-1", result: "closed", evidence: "It is gone.", where: { ...(LOW["where"] as [Json])[0], version: "base" } }, "REVIEW_RECHECK"],
        ["a high finding withdrawn without a proof", "rechecks[1].result", "withdrawn", "REVIEW_RECHECK"],
        ["a proof without breaks", "rechecks[0].proof.breaks", undefined, "REVIEW_PROOF"],
        ["a proof that exits 1", "rechecks[0].proof.exit", 1, "REVIEW_PROOF"],
        ["a proof on a path of the session", "rechecks[0].proof.command", "cat /tmp/x", "REVIEW_PROOF"],
      ],
      laterReview(),
      ROUND_2,
    );

    // A quote that is not there closes nothing.
    const invented = edited(edited(laterReview(), "rechecks[0].proof", undefined), "rechecks[0].where.quote", "expect(half(3)).toBe(1.5);");
    expect(codes(invented, ROUND_2)).not.toEqual([]);
    // Either a proof or a place is enough.
    for (const path of ["rechecks[0].proof", "rechecks[0].where"]) expect(codes(edited(laterReview(), path, undefined), ROUND_2), path).toEqual([]);
  });

  it("REQ-068/S-3/AC-2 refuses closed on the head where the finding was written, whatever the round", () => {
    const at = (head: string): Json => ({ ...ROUND_2, envelope: laterEnvelope(2, { head }) });
    expect(codes(laterReview(), at(FIRST_HEAD))).toEqual(["REVIEW_RECHECK"]);
    expect(codes(edited(laterReview(), "rechecks[0]", { id: "R1-1", result: "open", evidence: "Nothing moved." }), at(FIRST_HEAD))).toEqual([]);

    // In round 3 the finding of round 1 is still about the head of round 1, not about the one of round 2.
    const secondRecord = reviewRecord({
      envelope: laterEnvelope(2, { head: SECOND_HEAD }),
      review: { ...cleanReview(), rechecks: [{ id: "R1-1", result: "open", evidence: "Not yet." }, STANDS], missed_low: [] },
      open: [
        { finding: MEDIUM, since: 1, result: "open" },
        { finding: HIGH, since: 1, result: "stands" },
        { finding: LEFT, since: 1, result: "new" },
      ],
      result: goResult({ verdict: "NO-GO", blocking: ["R1-2"], to_settle: ["R1-1"], low: ["R1-3"] }),
    });
    const third = edited(laterReview(), "findings[0].id", "R3-1");
    const round3 = (head: string): Json => ({ ...ROUND_2, envelope: laterEnvelope(3, { head }), previous: [FIRST_RECORD, secondRecord] });
    expect(stillOpen(third, round3(SECOND_HEAD))).toEqual({ "R1-2": 1, "R1-3": 1, "R3-1": 3 });
    expect(codes(third, round3(FIRST_HEAD))).toEqual(["REVIEW_RECHECK"]);
  });

  it("REQ-068/S-3/AC-2 asks each new finding where it comes from, and keeps low defects of an earlier round apart", () => {
    const read = (version: string, file: string): readonly string[] | undefined => (file === OTHER_FILE ? [OTHER_LINE] : readText(version, file));
    const changes = { ...ROUND_2, read };
    const other = { file: OTHER_FILE, line: 1, quote: OTHER_LINE };
    const outside = (finding: Json): Json[] => [NEW, { ...NEW, id: "R2-2", where: [other], ...finding }];
    expectFaults(
      [
        ["no origin", "findings[0].origin", undefined, "REVIEW_ROUND"],
        ["this_round outside the files to cover", "findings", outside({}), "REVIEW_ROUND"],
        ["missed_before on a low one", "findings", outside({ origin: "missed_before", severity: "low" }), "REVIEW_ROUND"],
        ["a missed_low on a file to cover", "missed_low", [{ where: PLACE, text: "A word is wrong." }], "REVIEW_ROUND"],
        ["no missed_low", "missed_low", undefined, "REVIEW_ROUND"],
      ],
      laterReview(),
      changes,
    );
    expect(codes(edited(laterReview(), "rechecks", undefined), changes)).toContain("REVIEW_ROUND");

    expect(codes(edited(laterReview(), "findings", outside({ origin: "missed_before" })), changes)).toEqual([]);
    expect(codes(edited(laterReview(), "missed_low", [{ where: other, text: "A word is wrong." }]), changes)).toEqual([]);
  });

  it("REQ-068/S-3/AC-2 keeps an earlier finding open when an incomplete review leaves its recheck out", () => {
    const unread = edited(laterReview(), "files[0]", { path: STORY_FILE, read: "not_reviewed", why: "no time" });
    expect(stillOpen(edited(unread, "rechecks", []))).toEqual({ "R1-1": 1, "R1-2": 1, "R1-3": 1, "R2-1": 2 });
    // What is there is checked in full.
    expectFaults([["closed without a proof or a place", "rechecks", [{ id: "R1-1", result: "closed", evidence: "It is gone." }], "REVIEW_RECHECK"]], unread, ROUND_2);
  });
});

describe("REQ-068/S-3 what an earlier round saw", () => {
  const READ: Json = { path: STORY_FILE, read: "reviewed", result: "no_defect" };
  const UNREAD: Json = { path: STORY_FILE, read: "not_reviewed", why: "no time" };
  const NOTE = { earlier_note: "The doubt was wrong: the half is exact." };
  const SEEN = { result: "seen_not_reported", seen: "The half may be rounded." };

  const later = (file: Json): Json => ({ ...edited(cleanReview(), "files[0]", file), rechecks: [], missed_low: [] });
  const recordOf = (envelope: Json, review: Json, notCovered: readonly string[]): Json =>
    reviewRecord({ envelope, review, result: goResult({ verdict: notCovered.length > 0 ? "NO-GO" : "GO", not_covered: notCovered }) });
  const FIRST = recordOf(reviewEnvelope({ head: FIRST_HEAD }), edited(cleanReview(), "files[0]", { ...READ, ...SEEN }), [STORY_FILE]);
  const secondRecord = (file: Json, notCovered: readonly string[]): Json => recordOf(laterEnvelope(2, { head: SECOND_HEAD, answers_sha256: null }), later(file), notCovered);

  /** The codes for the file: not reviewed without a note and with one, then reviewed without a note and with one. */
  function answersOf(previous: readonly Json[]): string[][] {
    const envelope = laterEnvelope(previous.length + 1, { answers_sha256: null });
    return [UNREAD, { ...UNREAD, ...NOTE }, READ, { ...READ, ...NOTE }].map((file) => codes(later(file), { envelope, previous }));
  }
  const DUE = [[], ["REVIEW_FILES"], ["REVIEW_FILES"], []];
  const NOT_DUE = [[], ["REVIEW_FILES"], [], ["REVIEW_FILES"]];

  it("REQ-068/S-3/AC-3 asks the note in round 2, and still in round 3 when round 2 did not read the file", () => {
    expect(answersOf([FIRST])).toEqual(DUE);
    expect(answersOf([FIRST, secondRecord(UNREAD, [STORY_FILE])])).toEqual(DUE);
  });

  it("REQ-068/S-3/AC-3 asks no note once a round gave it, and asks again when that round saw something too", () => {
    expect(answersOf([FIRST, secondRecord({ ...READ, ...NOTE }, [])])).toEqual(NOT_DUE);
    expect(answersOf([FIRST, secondRecord({ ...READ, ...NOTE, ...SEEN }, [STORY_FILE])])).toEqual(DUE);
    // Another file, of which no round saw anything, has no note.
    const other = edited(later({ ...READ, ...NOTE }), "files[1].earlier_note", "Nothing was said.");
    expect(codes(other, { envelope: laterEnvelope(2, { answers_sha256: null }), previous: [FIRST] })).toEqual(["REVIEW_FILES"]);
  });

  it("REQ-068/S-3/AC-3 takes a blank note for no answer to what an earlier round saw", () => {
    const envelope = laterEnvelope(2, { answers_sha256: null });
    for (const blank of [" ", "\n\t "]) {
      expect(codes(later({ ...READ, earlier_note: blank }), { envelope, previous: [FIRST] }), JSON.stringify(blank)).toEqual(["REVIEW_FILES"]);
    }
  });
});
