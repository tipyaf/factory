import { describe, expect, it } from "vitest";
import { fingerprintText } from "../../../src/gate/fingerprint.ts";
import * as integrity from "../../../src/story/integrity.ts";
import { compareTests, digestProblems, redBaseline, testsFingerprint } from "../../../src/story/integrity.ts";
import type { StepRecord } from "../../../src/story/steps.ts";

const T = "REQ-010/S-1";

function step(target: string, kind: StepRecord["step"], fingerprints?: Record<string, string>): StepRecord {
  return { at: "2026-12-07T10:00:00.000Z", level: "L0", target, step: kind, ...(fingerprints === undefined ? {} : { fingerprints }) };
}

function brief(recorded: Record<string, string>, current: Record<string, string>): string[] {
  return compareTests(recorded, current).map((item) => `${item.code} ${item.message} @${item.path ?? ""}`);
}

describe("REQ-004/S-4 integrity decisions", () => {
  it("REQ-004/S-4/AC-1 compares with the latest red of the target", () => {
    expect(redBaseline([], T)).toBeUndefined();
    const records = [step(T, "red", { a: "1" }), step(T, "red", { a: "2" }), step("REQ-010/S-2", "red", { a: "3" }), step(T, "green")];
    expect(redBaseline(records, T)).toEqual({ kind: "files", fingerprints: { a: "2" } });
    expect(redBaseline([step(T, "green"), step(T, "started")], T)).toBeUndefined();
    expect(brief({ a: "1", b: "2" }, { b: "2", a: "1" })).toEqual([]);
  });

  it("REQ-004/S-4/AC-2 an edited test is found", () => {
    expect(brief({ a: "1", b: "2" }, { a: "1", b: "3" })).toEqual(["TEST_CHANGED b changed after the red commit @b"]);
  });

  it("REQ-004/S-4/AC-3 changed, then deleted, then added files, each sorted", () => {
    expect(brief({ "t/z": "1", "t/a": "1", "t/c": "1", "t/d": "1" }, { "t/d": "2", "t/c": "2", "t/y": "1", "t/b": "1" })).toEqual([
      "TEST_CHANGED t/c changed after the red commit @t/c",
      "TEST_CHANGED t/d changed after the red commit @t/d",
      "TEST_DELETED t/a was deleted after the red commit @t/a",
      "TEST_DELETED t/z was deleted after the red commit @t/z",
      "TEST_ADDED t/b was added after the red commit @t/b",
      "TEST_ADDED t/y was added after the red commit @t/y",
    ]);
  });
});

describe("REQ-046/S-4 host tests are compared with the last commit", () => {
  function host(head: Record<string, string>, current: Record<string, string>): string[] {
    const compare = (integrity as unknown as { compareHostTests: typeof compareTests }).compareHostTests;
    return compare(head, current).map((item) => `${item.code} ${item.message} @${item.path ?? ""}`);
  }

  it("REQ-046/S-4/AC-1 changed, then deleted, then added host files", () => {
    expect(host({ "h/a.test.ts": "1", "h/b.test.ts": "2" }, { "h/a.test.ts": "9", "h/c.test.ts": "3" })).toEqual([
      "TEST_CHANGED h/a.test.ts differs from the story branch's last commit: a host test changes only by a commit @h/a.test.ts",
      "TEST_DELETED h/b.test.ts was deleted and the deletion is not committed @h/b.test.ts",
      "TEST_ADDED h/c.test.ts was added and is not committed @h/c.test.ts",
    ]);
  });

  it("REQ-046/S-4/AC-1 equal maps give no problem", () => {
    expect(host({ "h/a.test.ts": "1", "h/b.test.ts": "2" }, { "h/b.test.ts": "2", "h/a.test.ts": "1" })).toEqual([]);
    expect(host({}, {})).toEqual([]);
  });

  it("REQ-046/S-4/AC-1 each kind is sorted by path", () => {
    expect(host({ "h/z": "1", "h/a": "1", "h/d": "1", "h/c": "1" }, { "h/d": "2", "h/c": "2", "h/y": "1", "h/b": "1" })).toEqual([
      "TEST_CHANGED h/c differs from the story branch's last commit: a host test changes only by a commit @h/c",
      "TEST_CHANGED h/d differs from the story branch's last commit: a host test changes only by a commit @h/d",
      "TEST_DELETED h/a was deleted and the deletion is not committed @h/a",
      "TEST_DELETED h/z was deleted and the deletion is not committed @h/z",
      "TEST_ADDED h/b was added and is not committed @h/b",
      "TEST_ADDED h/y was added and is not committed @h/y",
    ]);
  });
});

const COMMIT = "0123456789abcdef0123456789abcdef01234567";
const DIGEST = `sha256:${"a".repeat(64)}`;

/** A record as read from `steps.jsonl`, whose fields may have any form. */
function rawStep(kind: string, extra: Record<string, unknown>, target = T): StepRecord {
  return { at: "2026-12-07T10:00:00.000Z", level: "L0", target, step: kind, ...extra } as unknown as StepRecord;
}

function invalid(reason: string): unknown {
  return { kind: "invalid", problem: { code: "RED_RECORD_INVALID", message: `the latest red record of ${T} cannot be checked: ${reason}`, line: 1 } };
}

describe("REQ-056/S-1 the baseline of the latest red record", () => {
  it("REQ-056/S-1/AC-1 the latest record gives its baseline, in the old or the new form", () => {
    const tests = { fingerprint: testsFingerprint({ "t/a": "1", "t/b": "2" }), commit: COMMIT };
    const red = rawStep("red", { fingerprints: { "t/a": "1" } });
    const ruling = rawStep("ruling", { verdict: "accepted", tests });
    expect(redBaseline([red, ruling], T)).toEqual({ kind: "digest", tests });
    expect(redBaseline([red], T)).toEqual({ kind: "files", fingerprints: { "t/a": "1" } });
    expect(redBaseline([ruling, red], T)).toEqual({ kind: "files", fingerprints: { "t/a": "1" } });
  });

  it("REQ-056/S-1/AC-1 the fingerprint is the one of the pairs sorted by code unit, whatever the order of the keys", () => {
    const expected = fingerprintText('[["B","2"],["a","1"]]');
    expect(testsFingerprint({ a: "1", B: "2" })).toBe(expected);
    expect(testsFingerprint({ B: "2", a: "1" })).toBe(expected);
    expect(testsFingerprint({})).toBe(fingerprintText("[]"));
  });

  it("REQ-056/S-1/AC-1 other targets and rejected rulings are ignored, and an empty map or a 64-digit commit is a baseline", () => {
    const tests = { fingerprint: DIGEST, commit: "b".repeat(64) };
    const records = [
      rawStep("red", { fingerprints: { a: "1" } }),
      rawStep("review_red", { tests }),
      rawStep("ruling", { verdict: "rejected", fingerprints: { a: "2" } }),
      rawStep("red", { fingerprints: { a: "3" } }, "REQ-010/S-2"),
      rawStep("green", {}),
    ];
    expect(redBaseline(records, T)).toEqual({ kind: "digest", tests });
    expect(redBaseline([rawStep("red", { fingerprints: {} })], T)).toEqual({ kind: "files", fingerprints: {} });
  });

  it("REQ-056/S-1/AC-2 a latest record that cannot be checked is invalid, with no fallback", () => {
    const earlier = rawStep("red", { fingerprints: { a: "1" } });
    const cases: [Record<string, unknown>, string][] = [
      [{}, "it holds no test fingerprint"],
      [{ tests: { fingerprint: "sha256:abc", commit: COMMIT }, fingerprints: { a: "1" } }, "its test fingerprint is malformed"],
      [{ tests: { fingerprint: DIGEST, commit: "HEAD" } }, "its commit is malformed"],
      [{ fingerprints: { a: "1", b: 2 } }, "its file fingerprints are malformed"],
      [{ tests: null, fingerprints: { a: "1" } }, "its test fingerprint is malformed"],
    ];
    for (const [extra, reason] of cases) {
      expect(redBaseline([earlier, rawStep("red", extra)], T), JSON.stringify(extra)).toEqual(invalid(reason));
    }
  });

  it("REQ-056/S-1/AC-2 near misses of a fingerprint or a commit are refused, the fingerprint first", () => {
    const digits = "a".repeat(64);
    for (const fingerprint of [undefined, 1, "", digits, `sha256:${"A".repeat(64)}`, `${DIGEST}a`, `${DIGEST}\n`, ` ${DIGEST}`]) {
      expect(redBaseline([rawStep("red", { tests: { fingerprint, commit: "HEAD" } })], T), String(fingerprint)).toEqual(invalid("its test fingerprint is malformed"));
    }
    for (const commit of [undefined, 1, "", "main", COMMIT.slice(0, 7), COMMIT.toUpperCase(), `${COMMIT}0`, `${COMMIT}\n`, `--${COMMIT.slice(2)}`]) {
      expect(redBaseline([rawStep("red", { tests: { fingerprint: DIGEST, commit } })], T), String(commit)).toEqual(invalid("its commit is malformed"));
    }
  });
});

describe("REQ-056/S-1 the problems of a differing fingerprint", () => {
  const recorded = { "t/a": "1", "t/b": "2" };
  const tests = { fingerprint: fingerprintText(JSON.stringify(Object.entries(recorded))), commit: COMMIT };
  const current = { "t/a": "9", "t/c": "3" };

  it("REQ-056/S-1/AC-3 the same files give no problem, whatever the commit holds", () => {
    expect(digestProblems({ target: T, tests, current: { "t/b": "2", "t/a": "1" }, committed: undefined })).toEqual([]);
    expect(digestProblems({ target: T, tests, current: recorded, committed: current })).toEqual([]);
  });

  it("REQ-056/S-1/AC-3 a readable commit names the changed, deleted and added files", () => {
    expect(digestProblems({ target: T, tests, current, committed: recorded })).toEqual([
      { code: "TEST_CHANGED", message: "t/a changed after the red commit", line: 1, path: "t/a" },
      { code: "TEST_DELETED", message: "t/b was deleted after the red commit", line: 1, path: "t/b" },
      { code: "TEST_ADDED", message: "t/c was added after the red commit", line: 1, path: "t/c" },
    ]);
  });

  it("REQ-056/S-1/AC-3 a commit that cannot be read or does not hold the recorded files is still a refusal", () => {
    expect(digestProblems({ target: T, tests, current, committed: undefined })).toEqual([
      {
        code: "RED_COMMIT_UNREADABLE",
        message: `the test files of ${T} differ from its latest red record, and the recorded commit 0123456 cannot be read, so the files cannot be named`,
        line: 1,
      },
    ]);
    expect(digestProblems({ target: T, tests, current, committed: { ...current } })).toEqual([
      {
        code: "RED_COMMIT_MISMATCH",
        message: `the test files of ${T} differ from its latest red record, but not from the recorded commit 0123456: the record does not describe its commit`,
        line: 1,
      },
    ]);
  });
});
