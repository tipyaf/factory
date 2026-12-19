import { describe, expect, it } from "vitest";
import * as integrity from "../../../src/story/integrity.ts";
import { compareTests, redFingerprints } from "../../../src/story/integrity.ts";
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
    expect(redFingerprints([], T)).toBeUndefined();
    const records = [step(T, "red", { a: "1" }), step(T, "red", { a: "2" }), step("REQ-010/S-2", "red", { a: "3" }), step(T, "green")];
    expect(redFingerprints(records, T)).toEqual({ a: "2" });
    expect(redFingerprints([step(T, "green"), step(T, "started")], T)).toBeUndefined();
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
