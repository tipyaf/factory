import { describe, expect, it } from "vitest";
import { applyVerdict, readVerdict } from "../../../src/gate/verdict.ts";

interface Problem {
  readonly path?: string;
  readonly code: string;
  readonly message: string;
}

interface Entry {
  readonly id: string;
  readonly verdict: string;
  readonly reason?: string;
}

const ITEMS = ["behaviour-described", "ac-verifiable"];
const REASON = "AC-3 has no observable result";

function lines(...rows: readonly string[]): string {
  return [...rows, ""].join("\n");
}

/** The entries and the problems of a `readVerdict` result, whichever shape it takes. */
function parts(result: unknown): { entries: readonly Entry[] | undefined; problems: readonly Problem[] } {
  const value = result as Record<string, unknown>;
  const problems = Array.isArray(value["problems"]) ? (value["problems"] as Problem[]) : [];
  const list = value["entries"] ?? value["items"];
  return { entries: Array.isArray(list) ? (list as Entry[]) : undefined, problems };
}

const PASSING = {
  at: "2026-12-08T10:00:00.000Z",
  level: "L0",
  stage: "specs" as const,
  target: "REQ-010/S-1",
  result: "pass" as const,
  problems: [],
  fingerprints: { ".factory/requests/REQ-010/stories/S-1.md": "abc" },
  overridden: false,
};

describe("REQ-012/S-5 the verifier's verdict on the specs gate", () => {
  it("REQ-012/S-5/AC-1 reads a verdict with one entry per item", () => {
    const text = lines(
      "format: 1",
      "items:",
      "  - id: behaviour-described",
      "    verdict: pass",
      "  - id: ac-verifiable",
      "    verdict: refuse",
      `    reason: ${REASON}`,
    );
    const result = parts(readVerdict(text, ITEMS));
    expect(result.problems).toEqual([]);
    expect(result.entries).toEqual([
      expect.objectContaining({ id: "behaviour-described", verdict: "pass" }),
      expect.objectContaining({ id: "ac-verifiable", verdict: "refuse", reason: REASON }),
    ]);
  });

  it("REQ-012/S-5/AC-1 names the missing item and the missing reason", () => {
    const text = lines("format: 1", "items:", "  - id: ac-verifiable", "    verdict: refuse");
    const result = parts(readVerdict(text, ITEMS));
    expect(result.entries).toBeUndefined();
    expect(result.problems.length).toBeGreaterThanOrEqual(2);
    expect(result.problems.every((problem) => problem.code === "VERDICT_INVALID")).toBe(true);
    const messages = result.problems.map((problem) => problem.message);
    expect(messages.some((message) => message.includes("behaviour-described"))).toBe(true);
    expect(messages.some((message) => message.includes("reason"))).toBe(true);
  });

  it("REQ-012/S-5/AC-1 boundary: refuses a wrong format, an unknown or duplicate item, a wrong verdict and a blank reason", () => {
    const valid = ["  - id: behaviour-described", "    verdict: pass"];
    const cases: Record<string, string> = {
      format: lines("format: 2", "items:", ...valid, "  - id: ac-verifiable", "    verdict: pass"),
      unknown: lines("format: 1", "items:", ...valid, "  - id: ac-verifiable", "    verdict: pass", "  - id: rules-listed", "    verdict: pass"),
      duplicate: lines("format: 1", "items:", ...valid, "  - id: ac-verifiable", "    verdict: pass", "  - id: ac-verifiable", "    verdict: pass"),
      verdict: lines("format: 1", "items:", ...valid, "  - id: ac-verifiable", "    verdict: maybe"),
      blank: lines("format: 1", "items:", ...valid, "  - id: ac-verifiable", "    verdict: refuse", '    reason: "   "'),
    };
    for (const [name, text] of Object.entries(cases)) {
      const result = parts(readVerdict(text, ITEMS));
      expect(result.entries, name).toBeUndefined();
      expect(result.problems.length, name).toBeGreaterThan(0);
      expect(result.problems.every((problem) => problem.code === "VERDICT_INVALID"), name).toBe(true);
    }
  });

  it("REQ-012/S-5/AC-2 a refused item fails a passing record with its reason", () => {
    const entries = [
      { id: "behaviour-described", verdict: "pass" as const },
      { id: "ac-verifiable", verdict: "refuse" as const, reason: REASON },
    ];
    const record = applyVerdict(PASSING, entries, "run-42");
    expect(record.result).toBe("fail");
    const refused = record.problems.filter((problem) => problem.code === "VERIFIER_REFUSED");
    expect(refused).toHaveLength(1);
    expect(refused[0]?.message).toContain("ac-verifiable");
    expect(refused[0]?.message).toContain(REASON);
    expect(record.verifier.run_id).toBe("run-42");
    expect(record.verifier.items).toEqual(entries);
  });

  it("REQ-012/S-5/AC-2 an all-pass verdict keeps the record passing", () => {
    const entries = [
      { id: "behaviour-described", verdict: "pass" as const },
      { id: "ac-verifiable", verdict: "pass" as const },
    ];
    const record = applyVerdict(PASSING, entries, "run-43");
    expect(record.result).toBe("pass");
    expect(record.problems).toEqual([]);
    expect(record.verifier.run_id).toBe("run-43");
  });

  it("REQ-012/S-5/AC-2 a VERIFIER_REFUSED problem names the refused story file", () => {
    const record = applyVerdict(PASSING, [{ id: "ac-verifiable", verdict: "refuse" as const, reason: REASON }], "run-44");
    const refused = record.problems.find((problem) => problem.code === "VERIFIER_REFUSED");
    expect(refused?.path).toBe(".factory/requests/REQ-010/stories/S-1.md");
  });
});
