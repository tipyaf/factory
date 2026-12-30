import { describe, expect, it } from "vitest";
import { answerProblems, decisionProblems, findingPrint, nextReview, openAttempt, readJournal, stateNow } from "../../../src/check/review-journal.ts";
import type { Problem } from "../../../src/spec/read.ts";
import { cleanReview, edited, HEAD, reviewSchema, STORY_FILE, TEST_FILE, type Json } from "../../support/review-file.ts";
import { chained, HIGH, JournalBuilder, linesOf, LOW, MEDIUM, type RoundInput } from "../../support/review-journal.ts";
import { threeRefusals as threeRefusalsOn } from "../../support/review-keep.ts";

const NEXT_HEAD = "d4".repeat(20);
const OTHER_HEAD = "e5".repeat(20);
const ONE_MORE: Json = { action: "one-more-round" };

const print = (finding: Json): string => {
  const value: object = finding;
  return findingPrint(value as Parameters<typeof findingPrint>[0]);
};
const named = (finding: Json): Json => ({ id: finding["id"], print: print(finding) });

const left = (finding: Json): Json => ({ ...named(finding), answer: "left", reason: "The next story takes it." });
const disputed = (finding: Json): Json => ({ ...named(finding), answer: "disputed", evidence: "The callers give even numbers only." });
const corrected = (finding: Json, commit = NEXT_HEAD): Json => ({ ...named(finding), answer: "corrected", commit, changed: "An odd number is tried." });

/** A review whose findings are `findings`, all on `TEST_FILE`. */
function reviewWith(findings: readonly Json[], changes: Json = {}): Json {
  return { ...edited(cleanReview(), "files[1].result", findings.length > 0 ? "reported" : "no_defect"), findings, ...changes };
}

/** The review `review` with `STORY_FILE` left unread. */
const unread = (review: Json): Json => edited(review, "files[0]", { path: STORY_FILE, read: "not_reviewed", why: "the session ended" });

const later = (rechecks: readonly Json[] = []): Json => reviewWith([], { rechecks, missed_low: [] });
const recheck = (finding: Json, result: string): Json => ({ id: finding["id"], result, evidence: "It was tried." });
const stillOpen = (finding: Json, result = "open"): Json => ({ finding, since: 1, result });

const codesOf = (value: object): string[] => ("problems" in value ? (value.problems as readonly Problem[]).map((item) => item.code) : []);

describe("REQ-068/S-2 the round", () => {
  const refusal = (head = HEAD): RoundInput => ({ round: 1, head, review: reviewWith([MEDIUM]) });
  /** A later round whose recheck leaves the medium finding of round 1 open. */
  const again = (round: number, head: string): RoundInput => ({ round, head, review: later([recheck(MEDIUM, "open")]), earlier: [stillOpen(MEDIUM)] });
  const accepted = (): Json => ({ action: "accept", finding: named(MEDIUM), actor: "orchestrator", name: null, changed_by_me: false });
  const go = (round: number, head: string): RoundInput => ({ round, head, review: round === 1 ? cleanReview() : later() });

  function next(journal: JournalBuilder, head: string): unknown {
    const entries: object = journal.entries;
    const answer: object = nextReview(entries as Parameters<typeof nextReview>[0], head);
    return "problems" in answer ? codesOf(answer) : answer;
  }

  const threeRefusals = (): JournalBuilder => threeRefusalsOn(HEAD, NEXT_HEAD, OTHER_HEAD);

  it("REQ-068/S-2/AC-1 starts at round 1, and an attempt without a record is the same round, next attempt", () => {
    expect(next(new JournalBuilder(), HEAD)).toEqual({ round: 1, attempt: 1 });
    expect(next(new JournalBuilder().attempt(refusal()), HEAD)).toEqual({ round: 1, attempt: 2 });
    const second = new JournalBuilder().round(refusal()).answers(HEAD, NEXT_HEAD, [corrected(MEDIUM)]).attempt(again(2, NEXT_HEAD));
    expect(next(second, NEXT_HEAD)).toEqual({ round: 2, attempt: 2 });
  });

  it("REQ-068/S-2/AC-1 gives round 2 after a NO-GO only with an answer for each open finding, written since for this head", () => {
    const refused = (): JournalBuilder => new JournalBuilder().round(refusal());
    // The head of an empty commit is a head like another: never round 1 again.
    expect(next(refused().answers(HEAD, NEXT_HEAD, [disputed(MEDIUM)]), NEXT_HEAD)).toEqual({ round: 2, attempt: 1 });
    expect(next(refused().answers(HEAD, HEAD, [disputed(MEDIUM)]), HEAD)).toEqual({ round: 2, attempt: 1 });

    expect(next(refused().answers(HEAD, OTHER_HEAD, [disputed(MEDIUM)]), NEXT_HEAD)).toEqual(["REVIEW_ANSWER"]);
    expect(next(refused(), NEXT_HEAD)).toEqual(["REVIEW_ANSWER"]);
    expect(next(refused(), HEAD)).toEqual(["REVIEW_ANSWER"]);
    const two = new JournalBuilder().round({ ...refusal(), review: reviewWith([MEDIUM, HIGH]) }).answers(HEAD, NEXT_HEAD, [corrected(MEDIUM)]);
    expect(next(two, NEXT_HEAD), "one finding of two").toEqual(["REVIEW_ANSWER"]);

    // The answers were written before the last record: they are given again, on the same head too.
    const before = refused().answers(HEAD, HEAD, [disputed(MEDIUM)]).round(again(2, HEAD));
    expect(next(before, HEAD)).toEqual(["REVIEW_ANSWER"]);
  });

  it("REQ-068/S-2/AC-1 asks no answer after a NO-GO without a finding, nor after a GO on another head", () => {
    const file = new JournalBuilder().round({ round: 1, head: HEAD, review: unread(cleanReview()) });
    expect(next(file, HEAD)).toEqual({ round: 2, attempt: 1 });
    expect(next(new JournalBuilder().round(go(1, HEAD)), NEXT_HEAD)).toEqual({ round: 2, attempt: 1 });
    const low = new JournalBuilder().round({ round: 1, head: HEAD, review: reviewWith([LOW]) });
    expect(next(low, NEXT_HEAD), "an open low finding").toEqual({ round: 2, attempt: 1 });
  });

  it("REQ-068/S-2/AC-1 is done once the verdict of now lets this head pass", () => {
    expect(next(new JournalBuilder().round(go(1, HEAD)), HEAD)).toEqual(["REVIEW_DONE"]);
    expect(next(new JournalBuilder().round(refusal()).decision(HEAD, accepted()), HEAD), "accepted after the record").toEqual(["REVIEW_DONE"]);
    const third = new JournalBuilder().round(go(1, HEAD)).round(go(2, NEXT_HEAD)).round(go(3, OTHER_HEAD));
    expect(next(third, OTHER_HEAD), "a GO in round 3").toEqual(["REVIEW_DONE"]);
    expect(next(third, HEAD), "another head after round 3").toEqual(["REVIEW_ROUNDS_USED"]);
  });

  it("REQ-068/S-2/AC-1 stops after three rounds, and after a fourth that the user allowed once", () => {
    const newHead = "f6".repeat(20);
    for (const head of [OTHER_HEAD, newHead]) {
      const answered = threeRefusals().answers(OTHER_HEAD, head, [disputed(MEDIUM)]);
      expect(next(answered, head), head).toEqual(["REVIEW_ROUNDS_USED"]);
      const allowed = threeRefusals().decision(OTHER_HEAD, ONE_MORE).answers(OTHER_HEAD, head, [disputed(MEDIUM)]);
      expect(next(allowed, head), head).toEqual({ round: 4, attempt: 1 });
      const used = allowed.round(again(4, head)).answers(head, head, [disputed(MEDIUM)]);
      expect(next(used, head), head).toEqual(["REVIEW_ROUNDS_USED"]);
    }
  });
});

describe("REQ-068/S-2 the chain", () => {
  /** A schema with another limit for a note, and another list of classes. */
  function schemaWith(changes: Readonly<Record<string, unknown>>): string {
    let schema = reviewSchema();
    for (const [path, value] of Object.entries(changes)) schema = edited(schema, path, value);
    return JSON.stringify(schema);
  }
  const classes = ["false-statement", "unproven-behaviour", "old-class"];
  const LONG_SCHEMA = schemaWith({ "$defs.note.maxLength": 6000 });
  const OLD_SCHEMA = schemaWith({ "$defs.finding.properties.class.enum": classes });
  const NOTE: Json = { ...LOW, id: "R2-1", class: "old-class", origin: "missed_before" };
  const ACCEPT: Json = { action: "accept", finding: named(MEDIUM), changed_by_me: false };

  /**
   * Lines 1 to 7: an attempt, its record, a decision, the answers, an attempt, its record, a decision. Each record fits
   * its own schema only, and the second is a GO by the decision of line 3.
   */
  function sound(changes: Json = {}): JournalBuilder {
    const second: RoundInput = {
      round: 2,
      head: HEAD,
      review: { ...later(), findings: [NOTE] },
      earlier: [stillOpen(MEDIUM)],
      decisions: [ACCEPT] as readonly Json[],
      schema: OLD_SCHEMA,
      ...changes,
    };
    return new JournalBuilder()
      .round({ round: 1, head: HEAD, review: unread(reviewWith([MEDIUM], { summary: "x".repeat(5000) })), schema: LONG_SCHEMA })
      .decision(HEAD, ACCEPT)
      .answers(HEAD, HEAD, [left(MEDIUM)])
      .round(second)
      .decision(HEAD, ACCEPT);
  }

  const read = (text: string, files: ReadonlyMap<string, Uint8Array>): object => readJournal(text, files);

  function expectBroken(name: string, text: string, files: ReadonlyMap<string, Uint8Array>, seq: number): void {
    const answer = read(text, files);
    expect(codesOf(answer), name).toEqual(["REVIEW_JOURNAL_BROKEN"]);
    const [first] = (answer as { readonly problems: readonly Problem[] }).problems;
    expect(first?.message, name).toMatch(new RegExp(`\\b${String(seq)}\\b`));
  }

  /** The files of `journal` with one byte of `name` changed. */
  function altered(journal: JournalBuilder, name: string): Map<string, Uint8Array> {
    const bytes = Uint8Array.from(journal.files.get(name) ?? []);
    expect(bytes.length, name).toBeGreaterThan(0);
    bytes[bytes.length - 1] = (bytes.at(-1) ?? 0) ^ 1;
    return new Map([...journal.files, [name, bytes]]);
  }

  /** The text of `journal` with one line changed as it stands, the chain not computed again. */
  function lineChanged(journal: JournalBuilder, seq: number, from: string, to: string): string {
    const lines = journal.text.split("\n");
    const line = lines[seq - 1] ?? "";
    expect(line).toContain(from);
    lines[seq - 1] = line.replace(from, to);
    return lines.join("\n");
  }

  it("REQ-068/S-2/AC-2 gives the entries of a sound journal, each record read with its own schema", () => {
    const journal = sound();
    const { entries } = read(journal.text, journal.files) as { readonly entries: readonly Json[] };
    expect(entries).toEqual(journal.entries);
    const contents = entries.filter((entry) => entry["kind"] === "record").map((entry) => entry["content"] as Json);
    expect(contents.map((content) => (content["result"] as Json)["verdict"])).toEqual(["NO-GO", "GO"]);
    expect(contents.map((content) => (content["open"] as Json[]).map((item) => (item["finding"] as Json)["id"]))).toEqual([["R1-1"], ["R1-1", "R2-1"]]);
    expect(read("", new Map())).toEqual({ entries: [] });
  });

  it("REQ-068/S-2/AC-2 names the line of a kept file that changed or is lost", () => {
    const journal = sound();
    for (const [name, seq] of [
      ["round-1-attempt-1-envelope.json", 1],
      ["round-1-attempt-1-facts.json", 1],
      ["round-1-attempt-1-record.json", 2],
      ["round-1-attempt-1-report.txt", 2],
      ["round-1-attempt-1-log-1.jsonl", 2],
      ["round-2-attempt-1-record.json", 6],
      ["round-2-attempt-1-schema.json", 6],
    ] as const) {
      expectBroken(name, journal.text, altered(journal, name), seq);
      expectBroken(`${name} is lost`, journal.text, new Map([...journal.files].filter(([file]) => file !== name)), seq);
    }
    // The schema of the other record, or of `main`, is not the one that the record was written with.
    for (const schema of [LONG_SCHEMA, JSON.stringify(reviewSchema())]) {
      const other = sound({ schema });
      expectBroken("another schema", other.text, other.files, 6);
    }
  });

  it("REQ-068/S-2/AC-2 names the line after a changed one, or the changed one when it is not sound itself", () => {
    const journal = sound();
    const { files } = journal;
    const lines = journal.text.trimEnd().split("\n");
    const text = (kept: readonly (string | undefined)[]): string => `${kept.join("\n")}\n`;
    expectBroken("a reason", lineChanged(journal, 3, "The next request", "The best request"), files, 4);
    expectBroken("an answer", lineChanged(journal, 4, "The next story", "The best story"), files, 5);
    expectBroken("a seq", lineChanged(journal, 3, '"seq":3', '"seq":9'), files, 9);
    const previous = String(linesOf(journal.text)[2]?.["previous"]);
    expectBroken("a previous", lineChanged(journal, 3, previous, "0c".repeat(32)), files, 3);
    const report = String((linesOf(journal.text)[1]?.["report"] as Json)["sha256"]);
    expectBroken("the sha256 of a file", lineChanged(journal, 2, report, "0c".repeat(32)), files, 2);
    expectBroken("a line that is not JSON", lineChanged(journal, 3, "{", "("), files, 3);
    expectBroken("a line of another shape", lineChanged(journal, 3, '"kind"', '"kinds"'), files, 3);
    expectBroken("a removed line", text(lines.toSpliced(2, 1)), files, 4);
    expectBroken("a removed first line", text(lines.slice(1)), files, 2);
    expectBroken("two swapped lines", text([lines[0], lines[1], lines[3], lines[2], ...lines.slice(4)]), files, 4);
  });

  it("REQ-068/S-2/AC-2 refuses a sound chain with a second record of a round, or a record that follows no attempt of its own", () => {
    const journal = sound();
    const lines = linesOf(journal.text);
    const [attempt = {}, record = {}] = lines;
    expectBroken("the same record twice", chained([attempt, record, record]), journal.files, 3);
    const twice = new JournalBuilder().round({ round: 1, head: HEAD, review: reviewWith([MEDIUM]) }).round({ round: 1, attempt: 2, head: HEAD, review: cleanReview() });
    expectBroken("another attempt of the round", twice.text, twice.files, 4);
    expectBroken("no attempt", chained([record]), journal.files, 1);
    for (const [key, value] of [["round", 2], ["attempt", 2], ["head", OTHER_HEAD]] as const) {
      expectBroken(`an attempt with another ${key}`, chained([{ ...attempt, [key]: value }, record]), journal.files, 2);
    }
  });

  it("REQ-068/S-2/AC-2 computes the result of each record again, with the decisions before it", () => {
    const first = (changes: Partial<RoundInput>): JournalBuilder => new JournalBuilder().round({ round: 1, head: HEAD, review: reviewWith([HIGH]), ...changes });
    const forged = first({ result: { verdict: "GO", blocking: [] } });
    expectBroken("a GO with an open high finding", forged.text, forged.files, 2);
    const verdict = first({ result: { verdict: "GO" } });
    expectBroken("a GO that names what blocks it", verdict.text, verdict.files, 2);
    const ignored = sound({ decisions: [] });
    expectBroken("a decision left out", ignored.text, ignored.files, 6);

    // A decision that no line holds, and one that comes after the record.
    const review = reviewWith([MEDIUM]);
    const invented = first({ review, decisions: [ACCEPT] });
    expectBroken("a decision that is not there", invented.text, invented.files, 2);
    expectBroken("a decision after the record", first({ review, decisions: [ACCEPT] }).decision(HEAD, ACCEPT).text, invented.files, 2);

    // `came_back` needs the records of the earlier rounds.
    const back = (result: Json): JournalBuilder => {
      const finding = { ...MEDIUM, id: "R2-1", origin: "this_round" };
      return first({ review }).answers(HEAD, HEAD, [left(MEDIUM)]).round({ round: 2, head: HEAD, review: { ...reviewWith([finding]), rechecks: [], missed_low: [] }, earlier: [stillOpen(MEDIUM)], result });
    };
    expect(codesOf(read(back({}).text, back({}).files))).toEqual([]);
    expectBroken("a class that came back", back({ came_back: [] }).text, back({ came_back: [] }).files, 5);
  });
});

describe("REQ-068/S-2 decisions and answers", () => {
  const ALL: RoundInput = { round: 1, head: HEAD, review: unread(reviewWith([MEDIUM, LOW, HIGH])) };
  const SOME: RoundInput = { round: 1, head: HEAD, review: reviewWith([MEDIUM, LOW]) };
  const PASS_HIGH: Json = { finding: named(HIGH) };
  const PASS_FILE: Json = { file: STORY_FILE };
  const ACCEPT: Json = { action: "accept", finding: named(MEDIUM), actor: "orchestrator", name: null, changed_by_me: false };

  function now(journal: JournalBuilder, head = HEAD): Json {
    const entries: object = journal.entries;
    const answer: object = stateNow(entries as Parameters<typeof stateNow>[0], head);
    return answer as Json;
  }
  const after = (input: RoundInput, decisions: readonly Json[], head = HEAD): Json => now(decisions.reduce<JournalBuilder>((journal, item) => journal.decision(head, item), new JournalBuilder().round(input)));

  it("REQ-068/S-2/AC-3 counts each decision for its own finding or file, and never gives a plain GO for a high one", () => {
    const refused = after(ALL, []);
    expect(refused).toMatchObject({ verdict: "NO-GO", since: 1, blocking: ["R1-3"], to_settle: ["R1-1"], low: ["R1-2"], not_covered: [STORY_FILE] });

    const all = after(ALL, [PASS_HIGH, PASS_FILE, ACCEPT]);
    expect(all).toMatchObject({ verdict: "DECIDED-BY-USER", blocking: [], to_settle: [], accepted: ["R1-1"], not_covered: [STORY_FILE] });
    expect([...(all["decided_by_user"] as string[])].sort()).toEqual([STORY_FILE, "R1-3"].sort());
    for (const missing of [[PASS_FILE, ACCEPT], [PASS_HIGH, ACCEPT], [PASS_HIGH, PASS_FILE]]) expect(after(ALL, missing)["verdict"]).toBe("NO-GO");

    expect(after(SOME, [ACCEPT])).toMatchObject({ verdict: "GO", accepted: ["R1-1"], decided_by_user: [] });
    expect(after(SOME, [{ finding: named(MEDIUM) }]), "let-pass of a medium one").toMatchObject({ verdict: "GO", accepted: ["R1-1"], decided_by_user: [] });

    // Accepted before the last record of the same head.
    const before = new JournalBuilder()
      .round(SOME)
      .decision(HEAD, ACCEPT)
      .answers(HEAD, HEAD, [left(MEDIUM), left(LOW)])
      .round({ round: 2, head: HEAD, review: later(), earlier: [stillOpen(MEDIUM), stillOpen(LOW)], decisions: [ACCEPT] });
    expect(now(before)).toMatchObject({ verdict: "GO", accepted: ["R1-1"], since: 2 });
  });

  it("REQ-068/S-2/AC-3 changes nothing for a decision on another text or head, and has no verdict for another head", () => {
    const refused = after(ALL, []);
    const changed = { ...HIGH, problem: "Every number is wrong." };
    expect(after(ALL, [{ finding: { id: HIGH["id"], print: print(changed) } }])).toEqual(refused);
    expect(after(ALL, [PASS_HIGH, PASS_FILE, ACCEPT], OTHER_HEAD)).toEqual(refused);
    expect(after(ALL, [{ ...ACCEPT, finding: named(HIGH) }]), "a high one that is only accepted").toEqual(refused);
    expect(after(ALL, [{ finding: named({ ...HIGH, id: "R9-9" }) }, { file: TEST_FILE }])).toEqual(refused);

    // Decided for the head of round 1, the finding is still open on the head of round 2.
    const moved = new JournalBuilder().round(SOME).decision(HEAD, ACCEPT).round({ round: 2, head: NEXT_HEAD, review: later(), earlier: [stillOpen(MEDIUM), stillOpen(LOW)] });
    expect(now(moved, NEXT_HEAD)).toMatchObject({ verdict: "NO-GO", to_settle: ["R1-1"], accepted: [] });
    for (const state of [now(moved, HEAD), now(new JournalBuilder()), now(new JournalBuilder().attempt(ALL))]) {
      expect(Object.keys(state)).toEqual(["none"]);
      expect(state["none"]).toMatch(/\S/);
    }
  });

  it("REQ-068/S-2/AC-3 gives a finding another fingerprint as soon as its severity, class, a place or a text differs", () => {
    expect(print(HIGH)).toMatch(/^[0-9a-f]{64}$/);
    expect(print(structuredClone(HIGH))).toBe(print(HIGH));
    const changes: Readonly<Record<string, unknown>> = {
      severity: "medium",
      class: "other",
      title: "Another title",
      problem: "Another problem.",
      expected: "Something else.",
      closed_when: "Never.",
      "where[0].file": STORY_FILE,
      "where[0].line": 7,
      "where[0].quote": "another line",
      "where[0].version": "base",
      where: [...(HIGH["where"] as Json[]), { file: STORY_FILE, whole: true }],
    };
    const prints = Object.entries(changes).map(([path, value]) => print(edited(HIGH, path, value)));
    // The same characters, cut at another place.
    prints.push(print({ ...HIGH, title: "ab", problem: "c" }), print({ ...HIGH, title: "a", problem: "bc" }));
    expect(new Set([print(HIGH), ...prints]).size).toBe(prints.length + 1);
  });

  interface Asked {
    readonly history?: JournalBuilder;
    readonly open?: readonly Json[];
    readonly between?: readonly string[];
  }
  const OPEN = [stillOpen(MEDIUM, "new"), stillOpen(LOW, "new"), stillOpen(HIGH, "new")];
  const ANSWERS = [disputed(MEDIUM), left(LOW), corrected(HIGH)];

  function faults(answers: readonly Json[], { history = new JournalBuilder().round(ALL), open = OPEN, between = [OTHER_HEAD, NEXT_HEAD] }: Asked = {}): string[] {
    const id = (item: Json): string => String((item["finding"] as Json)["id"]);
    const input: object = {
      open: new Map(open.map((item) => [id(item), item])),
      answers: { format: 1, answers },
      history: history.entries,
      between: new Map(open.map((item) => [id(item), between])),
    };
    return [...new Set(answerProblems(input as Parameters<typeof answerProblems>[0]).map((item: Problem) => item.code))];
  }

  it("REQ-068/S-2/AC-3 takes sound answers, and refuses each one that does not fit its finding", () => {
    expect(faults(ANSWERS)).toEqual([]);
    const cases: readonly (readonly [name: string, answers: readonly Json[], code: string])[] = [
      ["another fingerprint", [{ ...disputed(MEDIUM), print: print({ ...MEDIUM, problem: "Another." }) }, left(LOW), corrected(HIGH)], "REVIEW_PRINT"],
      ["a finding that is not open", [...ANSWERS, left({ ...LOW, id: "R1-9" })], "REVIEW_ANSWER"],
      ["a finding left out", ANSWERS.slice(1), "REVIEW_ANSWER"],
      ["two answers for a finding", [...ANSWERS, left(LOW)], "REVIEW_ANSWER"],
      ["a high one left", [disputed(MEDIUM), left(LOW), left(HIGH)], "REVIEW_ANSWER"],
      ["a commit outside", [disputed(MEDIUM), left(LOW), corrected(HIGH, "ab".repeat(20))], "REVIEW_ANSWER"],
      ["the head where the finding was written", [disputed(MEDIUM), left(LOW), corrected(HIGH, HEAD)], "REVIEW_ANSWER"],
    ];
    for (const [name, answers, code] of cases) expect(faults(answers), name).toEqual([code]);
    expect(faults(ANSWERS, { between: [] }), "no commit between the heads").toEqual(["REVIEW_ANSWER"]);
  });

  it("REQ-068/S-2/AC-3 lets a finding be disputed once, and again only when no record judged the dispute", () => {
    const answered = (): JournalBuilder => new JournalBuilder().round(ALL).answers(HEAD, NEXT_HEAD, [disputed(MEDIUM), left(LOW), disputed(HIGH)]);
    const second = (rechecks: readonly Json[], result: string): RoundInput => ({
      round: 2,
      head: NEXT_HEAD,
      review: rechecks.length > 0 ? later(rechecks) : unread(later()),
      earlier: [stillOpen(MEDIUM, result), stillOpen(LOW), stillOpen(HIGH, result)],
    });
    const again = [disputed(MEDIUM), left(LOW), corrected(HIGH)];
    expect(faults(again, { history: answered().attempt(second([], "open")) }), "an attempt without a record").toEqual([]);

    const incomplete = second([], "open");
    expect(faults(again, { history: answered().round(incomplete), open: incomplete.earlier ?? [] }), "a review that left the recheck out").toEqual([]);

    for (const result of ["stands", "cannot_tell"]) {
      const judged = second([recheck(MEDIUM, result), recheck(HIGH, result)], result);
      const asked: Asked = { history: answered().round(judged), open: judged.earlier ?? [] };
      expect(faults(again, asked), result).toEqual(["REVIEW_ANSWER"]);
      expect(faults([left(MEDIUM), left(LOW), corrected(HIGH)], asked), result).toEqual([]);
      // A high one may be left only when its last recheck could not tell.
      expect(faults([left(MEDIUM), left(LOW), left(HIGH)], asked), result).toEqual(result === "cannot_tell" ? [] : ["REVIEW_ANSWER"]);
    }
  });
});

describe("REQ-070/S-1 the end of an attempt", () => {
  it("REQ-070/S-1/AC-5 reads the line attempt-end, and leaves no attempt to record until the next one", () => {
    const input: RoundInput = { round: 1, head: HEAD, review: cleanReview() };
    /** The number of the attempt that `check` may record, or the codes of the refusal. */
    const opened = (journal: JournalBuilder): unknown => {
      const read = readJournal(journal.text, journal.files);
      if ("problems" in read) return codesOf(read);
      const answer = openAttempt(read.entries, HEAD);
      return "problems" in answer ? codesOf(answer) : answer.attempt.attempt;
    };
    expect(opened(new JournalBuilder().attempt(input))).toBe(1);
    expect(opened(new JournalBuilder().attempt(input).attemptEnd(1, 1))).toEqual(["REVIEW_ATTEMPT"]);
    expect(opened(new JournalBuilder().attempt(input).attemptEnd(1, 1).attempt({ ...input, attempt: 2 }))).toBe(2);
  });
});

describe("REQ-068/S-2 who writes a decision", () => {
  const REASON = "The correction is small and proved.";
  const three = (): JournalBuilder => threeRefusalsOn(HEAD, NEXT_HEAD, OTHER_HEAD);

  function decided(journal: JournalBuilder, ask: Json): string[] {
    const usual = { action: "one-more-round", finding: null, file: null, head: OTHER_HEAD, actor: "orchestrator", name: "Orchestrator", changed_by_me: null, reason: REASON };
    const [entries, whole]: [object, object] = [journal.entries, { ...usual, ...ask }];
    return codesOf({ problems: decisionProblems(entries as Parameters<typeof decisionProblems>[0], whole as Parameters<typeof decisionProblems>[1]) });
  }

  it("REQ-068/S-2/AC-5 lets the user and the orchestrator write one more round, once, after round 3, with a name and a reason", () => {
    const early = new JournalBuilder().round({ round: 1, head: OTHER_HEAD, review: reviewWith([MEDIUM]) });
    for (const actor of ["user", "orchestrator"]) {
      expect(decided(three(), { actor }), actor).toEqual([]);
      expect(decided(early, { actor }), `${actor}, before round 3`).toEqual(["REVIEW_ROUNDS_USED"]);
      for (const before of ["user", "orchestrator"]) {
        const used = three().decision(OTHER_HEAD, { ...ONE_MORE, actor: before });
        expect(decided(used, { actor }), `${actor}, after that of the ${before}`).toEqual(["REVIEW_ROUNDS_USED"]);
      }
      expect(decided(three(), { actor, head: HEAD }), `${actor}, on another head`).toEqual(["REVIEW_DECISION"]);
      expect(decided(three(), { actor, reason: "Fine by me." }), `${actor}, with a short reason`).toEqual(["REVIEW_DECISION"]);
      expect(decided(three(), { actor, name: " O " }), `${actor}, with a short name`).toEqual(["REVIEW_DECISION"]);
    }
  });

  it("REQ-068/S-2/AC-5 lets nobody but the user pass a finding or a file, also after round 3", () => {
    const pass = { action: "let-pass", finding: named(MEDIUM) };
    expect(decided(three(), { ...pass, actor: "user" })).toEqual([]);
    expect(decided(three(), pass)).toEqual(["REVIEW_USER_ONLY"]);
    expect(decided(three(), { action: "let-pass", file: STORY_FILE })).toEqual(["REVIEW_USER_ONLY"]);
  });
});
