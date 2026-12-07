import { describe, expect, it } from "vitest";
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
