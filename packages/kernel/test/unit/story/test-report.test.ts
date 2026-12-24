import { describe, expect, it } from "vitest";
import { readTestReport, type TestReport } from "../../../src/story/test-report.ts";

const ENTRY = { name: "/repo/math.test.ts", status: "failed" };
const ASSERTION = { title: "halves", fullName: "math halves", status: "failed" };
const FULL = { ...ENTRY, message: "one test failed", assertionResults: [ASSERTION] };

/** The text of a report that holds these entries. */
function report(...entries: readonly unknown[]): string {
  return JSON.stringify({ testResults: entries });
}

/** The text of a report whose one entry holds these assertions. */
function asserting(...assertions: readonly unknown[]): string {
  return report({ ...ENTRY, assertionResults: assertions });
}

const REFUSED: readonly (readonly [string, string])[] = [
  ["a list", "[]"],
  ["null", "null"],
  ["an empty text", ""],
  ["a cut report", report(FULL).slice(0, -1)],
  ["a number", "1"],
  ["a JSON text", '"report"'],
  ["testResults as an object", '{"testResults": {}}'],
  ["testResults as null", '{"testResults": null}'],
  ["a null entry", '{"testResults": [null]}'],
  ["a list entry", '{"testResults": [[]]}'],
  ["a text entry", report("failed")],
  ["an entry with no name", report({ status: "failed" })],
  ["an entry with a number as name", report({ ...ENTRY, name: 1 })],
  ["an entry with no status", report({ name: ENTRY.name })],
  ["an entry with a number as status", report({ ...ENTRY, status: 1 })],
  ["an entry with a null message", report({ ...ENTRY, message: null })],
  ["an entry with a number as message", report({ ...ENTRY, message: 1 })],
  ["assertionResults as an object", report({ ...ENTRY, assertionResults: {} })],
  ["assertionResults as null", report({ ...ENTRY, assertionResults: null })],
  ["a null assertion", asserting(null)],
  ["a list assertion", asserting([])],
  ["an assertion with no status", asserting({ title: "halves", fullName: "math halves" })],
  ["an assertion with a number as status", asserting({ ...ASSERTION, status: 1 })],
  ["an assertion with a number as title", asserting({ ...ASSERTION, title: 1 })],
  ["an assertion with a null title", asserting({ ...ASSERTION, title: null })],
  ["an assertion with a number as fullName", asserting({ ...ASSERTION, fullName: 1 })],
  ["an assertion with a null fullName", asserting({ ...ASSERTION, fullName: null })],
  ["a wrong entry after a good one", report(FULL, null)],
  ["a wrong assertion after a good one", asserting(ASSERTION, null)],
];

const ACCEPTED: readonly (readonly [string, TestReport])[] = [
  ["an empty object", {}],
  ["an empty list of results", { testResults: [] }],
  ["an entry with only name and status", { testResults: [ENTRY] }],
  ["an entry with no assertion", { testResults: [{ ...ENTRY, assertionResults: [] }] }],
  ["an assertion with only a status", { testResults: [{ ...ENTRY, assertionResults: [{ status: "passed" }] }] }],
];

describe("REQ-063/S-1 the reader of the test report", () => {
  it("REQ-063/S-1/AC-1 a text of a wrong shape gives undefined and never throws", () => {
    for (const [name, text] of REFUSED) {
      expect(() => readTestReport(text), name).not.toThrow();
      expect(readTestReport(text), name).toBeUndefined();
    }
  });

  it("REQ-063/S-1/AC-1 a text of the right shape gives the parsed object", () => {
    for (const [name, value] of ACCEPTED) expect(readTestReport(JSON.stringify(value)), name).toEqual(value);
    const full = { startTime: 1, testResults: [{ ...FULL, startTime: 1, assertionResults: [{ ...ASSERTION, startTime: 1 }] }] };
    expect(readTestReport(JSON.stringify(full)), "a full entry with unknown keys").toEqual(full);
  });
});
