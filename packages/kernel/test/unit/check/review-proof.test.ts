import { describe, expect, it } from "vitest";
import { findingPrint } from "../../../src/check/review-journal.ts";
import { closeProblems, proofAccepted, proofResult } from "../../../src/check/review-proof.ts";
import type { Finding, Recheck, Replay, ReplayRun } from "../../../src/check/review-shape.ts";
import type { Problem } from "../../../src/spec/read.ts";
import { reviewEnvelope, type Json } from "../../support/review-file.ts";

/**
 * What the story leaves to its tests:
 * - `proofAccepted(purpose, on_head, on_other)` joins the two states of a proof, and gives `accepted` of its entry in `replays`;
 * - a command whose repair failed, or changed no file, did not start;
 * - `open` of `closeProblems` is the list of the last record.
 */

type Run = Parameters<typeof proofResult>[0];

const exits = (exit: number | null, changes: Partial<Run> = {}): Run => ({ exit, started: true, timed_out: false, over_limit: false, ...changes });
const replayRun = (run: Run): ReplayRun => ({ result: proofResult(run), exit: run.exit, seconds: 1, output: "" });
const NOT_STARTED = exits(null, { started: false });

describe("REQ-070/S-3 the result of a proof", () => {
  it("REQ-070/S-3/AC-1 says gone for exit 0, still there for another exit, and cannot tell when the command had no end of its own", () => {
    for (const [name, run, result] of [
      ["exit 0", exits(0), "gone"],
      ["exit 1", exits(1), "still there"],
      ["exit 2", exits(2), "still there"],
      ["exit 124", exits(124), "cannot tell"],
      ["exit 126", exits(126), "cannot tell"],
      ["exit 127", exits(127), "cannot tell"],
      ["exit 137", exits(137), "cannot tell"],
      ["a timeout", exits(null, { timed_out: true }), "cannot tell"],
      ["too much output", exits(null, { over_limit: true }), "cannot tell"],
      ["no start", NOT_STARTED, "cannot tell"],
    ] as const) {
      expect(proofResult(run), name).toBe(result);
    }
  });

  it("REQ-070/S-3/AC-1 says still there up to exit 128, and never trusts an exit code beside a timeout, a limit or a failed start", () => {
    for (const exit of [123, 125, 128]) expect(proofResult(exits(exit)), String(exit)).toBe("still there");
    expect(proofResult(exits(129))).toBe("cannot tell");
    for (const exit of [0, 1]) {
      for (const fault of [{ timed_out: true }, { over_limit: true }, { started: false }]) {
        expect(proofResult(exits(exit, fault)), `${String(exit)} ${JSON.stringify(fault)}`).toBe("cannot tell");
      }
    }
  });

  it("REQ-070/S-3/AC-1 accepts only the proof that shows the defect as it is, and no defect in the harmless state", () => {
    const cases: readonly (readonly [string, Run, Run])[] = [
      ["`true`", exits(0), exits(0)],
      ["`false`", exits(1), exits(1)],
      ["a command that cannot tell", exits(127), exits(127)],
      ["a command that cannot tell as it is", exits(127), exits(0)],
      ["a repair that fails", exits(1), NOT_STARTED],
      ["a repair that changes no file", exits(1), NOT_STARTED],
      ["the two states the wrong way round", exits(0), exits(1)],
      ["a real one", exits(1), exits(0)],
    ];
    const accepted = cases.filter(([, asIs, harmless]) => proofAccepted("finding", replayRun(asIs), replayRun(harmless)));
    expect(accepted.map(([name]) => name)).toEqual(["a real one"]);
  });

  it("REQ-070/S-3/AC-1 accepts a correction that is gone, and a withdrawal that is gone and still there after its break", () => {
    const [gone, still, unknown] = [exits(0), exits(1), NOT_STARTED].map(replayRun) as [ReplayRun, ReplayRun, ReplayRun];
    expect([gone, still, unknown].map((run) => proofAccepted("correction", run, null))).toEqual([true, false, false]);
    expect(proofAccepted("withdrawal", gone, still)).toBe(true);
    for (const [onHead, onOther] of [[gone, gone], [gone, unknown], [still, gone], [still, still], [unknown, still]] as const) {
      expect(proofAccepted("withdrawal", onHead, onOther), `${onHead.result}, ${onOther.result}`).toBe(false);
    }
  });
});

const WRITTEN = "d1".repeat(20);
const CORRECTION = "d2".repeat(20);
const HEAD = "d3".repeat(20);
const ELSEWHERE = "d4".repeat(20);

const GUIDE = "docs/guide.md";
const REMOVED = "docs/removed.md";
/** Two files that did not change since the finding was written; the second has no line. */
const NOTES = "docs/notes.md";
const EMPTY = "docs/empty.md";

const READING = { read: "The source halves the even numbers only." } as const;
const COMMAND = { command: "node check.js", exit: 1, output: "", harmless: { after: "node repair.js" } } as const;

const finding = (changes: Partial<Finding> = {}): Finding => ({
  id: "R1-1",
  severity: "high",
  class: "wrong-logic",
  title: "An odd number loses its rest",
  where: [{ file: GUIDE, line: 2, quote: "Halve every number." }],
  problem: "The rest is dropped.",
  proof: COMMAND,
  expected: "The rest is kept.",
  closed_when: "The half of 3 is 1.5.",
  status: "confirmed",
  ...changes,
});

const [GONE, STILL, UNKNOWN] = [
  { result: "gone", exit: 0, seconds: 1, output: "" },
  { result: "still there", exit: 1, seconds: 1, output: "" },
  { result: "cannot tell", exit: null, seconds: 1, output: "" },
] as const satisfies readonly ReplayRun[];

const entry = (purpose: Replay["purpose"], head: string, onHead: ReplayRun, onOther: ReplayRun | null, accepted: boolean): Replay => ({
  id: "R1-1",
  print: findingPrint(finding()),
  head,
  purpose,
  on_head: onHead,
  on_other: onOther,
  accepted,
});
const ACCEPTED = entry("finding", WRITTEN, STILL, GONE, true);
const REFUSED = entry("finding", WRITTEN, STILL, STILL, false);

interface Asked {
  readonly item?: Finding;
  readonly recheck: Omit<Recheck, "id" | "evidence">;
  readonly replays?: readonly Replay[];
  /** The head of the review, and the commit of the answer. */
  readonly head?: string;
  readonly commit?: string;
}

/** The codes of the problems and the ids in `stands`, for a finding of round 1 in a review of round 2. */
function closing({ item = finding(), recheck, replays = [], head = HEAD, commit = CORRECTION }: Asked): { readonly codes: readonly string[]; readonly stands: readonly string[] } {
  const print = findingPrint(item);
  const answer: Json = recheck.result === "withdrawn" ? { answer: "disputed", evidence: "The rest is kept." } : { answer: "corrected", commit, changed: "The rest is kept." };
  const moved = head !== WRITTEN;
  const input: object = {
    envelope: reviewEnvelope({ round: 2, head, trial: false, pr: 7 }),
    rechecks: [{ id: item.id, evidence: "The line says it.", ...recheck }],
    open: [{ finding: item, since: 1, result: "new" }],
    answers: { format: 1, answers: [{ id: item.id, print, ...answer }] },
    replays: replays.map((replay) => ({ ...replay, print })),
    since: new Map([[item.id, { head: WRITTEN, commits: moved ? [CORRECTION, head] : [], files: moved ? [GUIDE, REMOVED] : [] }]]),
  };
  const { problems, stands } = closeProblems(input as Parameters<typeof closeProblems>[0]);
  return { codes: [...new Set<string>(problems.map((item: Problem) => item.code))], stands };
}

const PASSES = { codes: [], stands: [] };
const CLOSE = { codes: ["REVIEW_CLOSE"], stands: [] };

const PLACES = {
  "a line of a changed file": { file: GUIDE, line: 2, quote: "Halve every number and keep the rest." },
  "the removed file": { file: REMOVED, whole: true },
  "a line of a file that did not change": { file: NOTES, line: 2, quote: "Halve an even number." },
  "an empty file that did not change": { file: EMPTY, whole: true },
} as const;
const placed = Object.entries(PLACES);
const closed = (where: Recheck["where"] = PLACES["a line of a changed file"]): Asked["recheck"] => ({ result: "closed", where });

describe("REQ-070/S-3 what may be closed or withdrawn", () => {
  it("REQ-070/S-3/AC-2 closes a finding with an accepted proof only when that proof is gone on exactly this head", () => {
    const corrected = entry("correction", HEAD, GONE, null, true);
    expect(closing({ recheck: closed(), replays: [ACCEPTED, corrected] })).toEqual(PASSES);
    for (const [name, asked] of [
      ["still there", { replays: [ACCEPTED, entry("correction", HEAD, STILL, null, false)] }],
      ["cannot tell", { replays: [ACCEPTED, entry("correction", HEAD, UNKNOWN, null, false)] }],
      ["gone on an earlier head, still there on this one", { replays: [ACCEPTED, entry("correction", CORRECTION, GONE, null, true), entry("correction", HEAD, STILL, null, false)] }],
      ["a commit outside the two heads", { replays: [ACCEPTED, corrected], commit: ELSEWHERE }],
      ["the head where it was written", { replays: [ACCEPTED, entry("correction", WRITTEN, GONE, null, true)], head: WRITTEN, commit: WRITTEN }],
    ] as const) {
      expect(closing({ recheck: closed(), ...asked }), name).toEqual(CLOSE);
    }
  });

  it("REQ-070/S-3/AC-2 refuses in each case to close on a proof that was never run, or that has no run on this head", () => {
    const lists = { "never run": [], "no run on this head": [ACCEPTED, entry("correction", CORRECTION, GONE, null, true)] };
    for (const [name, replays] of Object.entries(lists)) {
      for (const [place, where] of placed) expect(closing({ recheck: closed(where), replays }), `${name}, ${place}`).toEqual(CLOSE);
      expect(closing({ recheck: closed(), replays, commit: ELSEWHERE }), `${name}, another commit`).toEqual(CLOSE);
      expect(closing({ recheck: closed(), replays, head: WRITTEN, commit: WRITTEN }), `${name}, the same head`).toEqual(CLOSE);
    }
  });

  it("REQ-070/S-3/AC-2 closes a finding proved by reading, or whose proof was refused, on a file that changed since", () => {
    const passes = ["a line of a changed file", "the removed file"];
    for (const [name, asked] of [
      ["proved by reading", { item: finding({ proof: READING }) }],
      ["proved by reading, in the file that the correction removed", { item: finding({ proof: READING, where: [{ file: REMOVED, line: 1, quote: "Halve no number." }] }) }],
      ["a refused proof", { item: finding({ status: "plausible" }), replays: [REFUSED] }],
    ] as const) {
      for (const [place, where] of placed) expect(closing({ ...asked, recheck: closed(where) }), `${name}, ${place}`).toEqual(passes.includes(place) ? PASSES : CLOSE);
      expect(closing({ ...asked, recheck: { result: "closed" } }), `${name}, no place`).toEqual(CLOSE);
      expect(closing({ ...asked, recheck: closed(), commit: ELSEWHERE }), `${name}, another commit`).toEqual(CLOSE);
      expect(closing({ ...asked, recheck: closed(), head: WRITTEN, commit: WRITTEN }), `${name}, the same head`).toEqual(CLOSE);
    }
  });

  it("REQ-070/S-3/AC-2 withdraws a high finding on a sound proof only, and leaves each other one open", () => {
    const recheck = { result: "withdrawn", proof: { command: "node other.js", exit: 0, output: "", breaks: "node break.js" } } as const;
    const read = finding({ proof: READING });
    const sound = entry("withdrawal", HEAD, GONE, STILL, true);
    const first = (run: ReplayRun): Replay => entry("correction", HEAD, run, null, run === GONE);
    const stands = { codes: [], stands: ["R1-1"] };
    for (const [name, item, replays, expected] of [
      ["sound", read, [sound], PASSES],
      ["sound, and the first accepted proof is gone too", finding(), [ACCEPTED, first(GONE), sound], PASSES],
      ["sound, after a first proof that was refused", finding({ status: "plausible" }), [REFUSED, sound], PASSES],
      ["passes in both states", read, [entry("withdrawal", HEAD, GONE, GONE, false)], stands],
      ["breaks a file that the finding does not name", read, [entry("withdrawal", HEAD, GONE, UNKNOWN, false)], stands],
      ["sound on another head", read, [entry("withdrawal", CORRECTION, GONE, STILL, true)], stands],
      ["not run", read, [], stands],
      ["sound, and the first accepted proof is still there", finding(), [ACCEPTED, first(STILL), sound], stands],
      ["sound, and the first accepted proof has no run on this head", finding(), [ACCEPTED, sound], stands],
      ["sound, and the first proof was never run", finding(), [sound], stands],
    ] as const) {
      expect(closing({ item, recheck, replays }), name).toEqual(expected);
    }
  });

  it("REQ-070/S-3/AC-2 withdraws a medium or a low finding with evidence in words, and says nothing of one that stays open", () => {
    for (const severity of ["medium", "low"] as const) expect(closing({ item: finding({ severity, proof: READING }), recheck: { result: "withdrawn" } }), severity).toEqual(PASSES);
    for (const result of ["open", "stands", "cannot_tell"] as const) expect(closing({ recheck: { result } }), result).toEqual(PASSES);
  });
});
