import { describe, expect, it } from "vitest";
import { applyVerdict, readVerdict } from "../../../src/gate/verdict.ts";
import type { GateRecord } from "../../../src/state/records.ts";

const ITEMS = ["behaviour-described", "ac-verifiable"];

function lines(...rows: readonly string[]): string {
  return [...rows, ""].join("\n");
}

/** The messages of a `readVerdict` result, once checked that it has no entries and only `VERDICT_INVALID` problems. */
function refusal(text: string): readonly string[] {
  const result = readVerdict(text, ITEMS);
  expect(result.entries).toBeUndefined();
  expect(result.problems.map((problem) => problem.code).every((code) => code === "VERDICT_INVALID")).toBe(true);
  return result.problems.map((problem) => problem.message);
}

function passing(target: string): GateRecord {
  return {
    at: "2026-12-08T10:00:00.000Z",
    level: "L0",
    stage: "specs",
    target,
    result: "pass",
    problems: [],
    fingerprints: {},
    overridden: false,
  };
}

describe("REQ-018/S-6 the verdict file", () => {
  it("REQ-018/S-6/AC-1 a text that is not a YAML mapping gives one problem", () => {
    for (const text of ["- a", "plain text", "null", "format: ["]) {
      expect(refusal(text), text).toEqual(["the file is not a YAML mapping"]);
    }
  });

  it("REQ-018/S-6/AC-1 a wrong format or a missing list is named", () => {
    const both = ["  - id: behaviour-described", "    verdict: pass", "  - id: ac-verifiable", "    verdict: pass"];
    expect(refusal(lines("format: 2", "items:", ...both))).toEqual(["`format` must be 1"]);
    expect(refusal(lines("format: 1", "items: {}"))).toEqual(["`items` must be a list"]);
    expect(refusal(lines("format: 2"))).toEqual(["`format` must be 1", "`items` must be a list"]);
  });

  it("REQ-018/S-6/AC-2 every invalid entry is named, in order", () => {
    const text = lines(
      "format: 1",
      "items:",
      "  - null",
      "  - 7",
      "  - id: other",
      "    verdict: pass",
      "  - id: behaviour-described",
      "    verdict: pass",
      "  - id: behaviour-described",
      "    verdict: refuse",
      "    reason: twice",
      "  - id: ac-verifiable",
      "    verdict: maybe",
    );
    expect(refusal(text)).toEqual([
      "unknown item (no id)",
      "unknown item (no id)",
      "unknown item `other`",
      "item `behaviour-described` appears more than once",
      "item `ac-verifiable`: `verdict` must be `pass` or `refuse`",
    ]);
  });

  it("REQ-018/S-6/AC-2 a pass entry carries no reason", () => {
    const text = lines(
      "format: 1",
      "items:",
      "  - id: behaviour-described",
      "    verdict: pass",
      "    reason: fine",
      "  - id: ac-verifiable",
      "    verdict: refuse",
      "    reason: AC-2 holds today",
    );
    const result = readVerdict(text, ITEMS);
    expect(result.problems).toEqual([]);
    expect(result.entries).toEqual([
      { id: "behaviour-described", verdict: "pass" },
      { id: "ac-verifiable", verdict: "refuse", reason: "AC-2 holds today" },
    ]);
  });

  it("REQ-018/S-6/AC-3 a refusal names its item and the refused file", () => {
    const request = applyVerdict(passing("REQ-010"), [{ id: "ac-verifiable", verdict: "refuse", reason: "too vague" }], "run-1");
    expect(request.problems).toEqual([
      { path: ".factory/requests/REQ-010/request.md", line: 1, code: "VERIFIER_REFUSED", message: "ac-verifiable: too vague" },
    ]);
    const story = applyVerdict(passing("REQ-010/S-1"), [{ id: "ac-verifiable", verdict: "refuse" }], "run-2");
    expect(story.problems).toEqual([
      { path: ".factory/requests/REQ-010/stories/S-1.md", line: 1, code: "VERIFIER_REFUSED", message: "ac-verifiable: " },
    ]);
  });
});
