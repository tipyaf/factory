import { describe, expect, it } from "vitest";
import {
  attributeFailures,
  attributionLines,
  lastLines,
  notLandedProblems,
  requestCheckLines,
  requestCheckRecord,
  type Attribution,
} from "../../../src/story/request.ts";
import type { StepRecord } from "../../../src/story/steps.ts";

const FILE = "packages/kernel/test/unit/square.test.ts";
const AT = "2026-12-07T10:00:00.000Z";
const HEAD = "0123456789abcdef0123456789abcdef01234567";

const doubles = { file: FILE, title: "REQ-010/S-1/AC-1 doubles" };
const helper = { file: FILE, title: "helper agrees" };
const mixed: Attribution = { attributed: { "REQ-010/S-1": [doubles] }, unattributed: [helper] };

function landed(target: string): StepRecord {
  return { at: AT, level: "L0", target, step: "landed" };
}

describe("REQ-024/S-1 the attribution and request-check decisions", () => {
  it("REQ-024/S-1/AC-1 a story id without a story number sorts first, and trailing text reads as none", () => {
    const whole = { file: FILE, title: "REQ-010/AC-1 whole" };
    const trailing = { file: FILE, title: "REQ-010/S-11x/AC-1 trailing" };
    const two = { file: FILE, title: "REQ-010/S-2/AC-1 squares" };
    const result = attributeFailures({
      request: "REQ-010",
      stories: ["REQ-010", "REQ-010/S-11x", "REQ-010/S-2"],
      failed: [two, trailing, whole],
    });
    expect(Object.keys(result.attributed)).toEqual(["REQ-010", "REQ-010/S-11x", "REQ-010/S-2"]);
    expect(result.attributed).toEqual({ "REQ-010": [whole], "REQ-010/S-11x": [trailing], "REQ-010/S-2": [two] });
  });

  it("REQ-024/S-1/AC-2 the text after the AC ID must start with a digit", () => {
    const failed = [{ file: FILE, title: "REQ-010/S-1/AC- helper 2" }];
    const result = attributeFailures({ request: "REQ-010", stories: ["REQ-010/S-1"], failed });
    expect(result.attributed).toEqual({});
    expect(result.unattributed).toEqual(failed);
  });

  const failedInput = {
    at: AT,
    level: "L0",
    request: "REQ-010",
    head: HEAD,
    checks: [
      { name: "unit tests", ok: true },
      { name: "integration tests", ok: false },
    ],
  };

  it("REQ-024/S-1/AC-3 a record with a failed test carries the attribution titles", () => {
    const first = requestCheckRecord({ ...failedInput, attribution: mixed });
    expect(first.result).toBe("fail");
    expect(first.attributed).toEqual({ "REQ-010/S-1": ["REQ-010/S-1/AC-1 doubles"] });
    expect(first.unattributed).toEqual(["helper agrees"]);
    const second = requestCheckRecord({ ...failedInput, attribution: { attributed: { "REQ-010/S-1": [doubles] }, unattributed: [] } });
    expect(second.attributed).toEqual({ "REQ-010/S-1": ["REQ-010/S-1/AC-1 doubles"] });
    expect(second.unattributed).toEqual([]);
  });

  it("REQ-024/S-1/AC-3 a record without attribution or with the empty attribution has no attribution keys", () => {
    const none = requestCheckRecord(failedInput);
    const empty = requestCheckRecord({ ...failedInput, attribution: { attributed: {}, unattributed: [] } });
    for (const record of [none, empty]) {
      expect(record).not.toHaveProperty("attributed");
      expect(record).not.toHaveProperty("unattributed");
    }
  });

  it("REQ-024/S-1/AC-4 the stories that have not landed are named", () => {
    expect(notLandedProblems("REQ-010", ["S-1", "S-2"], [landed("REQ-010/S-1")])).toEqual([
      { code: "REQUEST_NOT_LANDED", message: "REQ-010 has stories that have not landed: REQ-010/S-2", line: 1 },
    ]);
  });

  it("REQ-024/S-1/AC-4 no problem when every story has landed", () => {
    expect(notLandedProblems("REQ-010", ["S-1", "S-2"], [landed("REQ-010/S-1"), landed("REQ-010/S-2")])).toEqual([]);
  });

  it("REQ-024/S-1/AC-5 the tail of a check output is its last lines", () => {
    expect(lastLines("one\ntwo\nthree\n", 2)).toBe("two\nthree");
    const numbered = Array.from({ length: 41 }, (_, index) => `line ${String(index + 1)}`);
    expect(lastLines(numbered.join("\n"))).toBe(numbered.slice(1).join("\n"));
  });

  const reports = [
    { name: "unit tests", ok: true, output: "" },
    { name: "integration tests", ok: false, output: "x\ny\n" },
  ];

  it("REQ-024/S-1/AC-6 the report prints one line per check, the attribution, the failures' tails and the verdict", () => {
    expect(requestCheckLines("REQ-010", reports, mixed)).toEqual([
      "unit tests: pass",
      "integration tests: fail",
      "REQ-010/S-1: 1 failing tests",
      "unattributed: 1 failing tests",
      "--- integration tests",
      "x\ny",
      "request check REQ-010: failed",
    ]);
    expect(requestCheckLines("REQ-010", reports)).toEqual([
      "unit tests: pass",
      "integration tests: fail",
      "--- integration tests",
      "x\ny",
      "request check REQ-010: failed",
    ]);
  });

  it("REQ-024/S-1/AC-6 every check passed gives the passed verdict and no failure tail", () => {
    const passed = [
      { name: "unit tests", ok: true, output: "a\n" },
      { name: "integration tests", ok: true, output: "b\n" },
    ];
    expect(requestCheckLines("REQ-010", passed)).toEqual(["unit tests: pass", "integration tests: pass", "request check REQ-010: passed"]);
  });

  it("REQ-024/S-1/AC-7 the attribution lines count the tests per story", () => {
    const t2 = { file: FILE, title: "REQ-010/S-2/AC-2 squares" };
    const attributed = { "REQ-010/S-1": [doubles], "REQ-010/S-2": [doubles, t2] };
    expect(attributionLines({ attributed, unattributed: [helper] })).toEqual([
      "REQ-010/S-1: 1 failing tests",
      "REQ-010/S-2: 2 failing tests",
      "unattributed: 1 failing tests",
    ]);
    expect(attributionLines({ attributed, unattributed: [] })).toEqual(["REQ-010/S-1: 1 failing tests", "REQ-010/S-2: 2 failing tests"]);
  });
});
