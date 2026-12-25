import { describe, expect, it } from "vitest";
import { gateRecords } from "../../../src/check/review-run.ts";

const RECORD = { at: "2026-12-25T00:00:00.000Z", level: "story", stage: "dev", target: "REQ-001/S-1", result: "pass", problems: [], fingerprints: { "docs/guide.md": "sha256:1" }, overridden: false };

describe("REQ-070/S-2 the gate records of the head", () => {
  it("REQ-070/S-2/AC-4 reads the lines that are gate records, and none when one line is not", () => {
    const text = (value: unknown): string => `${JSON.stringify(RECORD)}\n${typeof value === "string" ? value : JSON.stringify(value)}\n`;
    expect(gateRecords("")).toEqual([]);
    expect(gateRecords(text(RECORD))).toEqual([RECORD, RECORD]);
    for (const line of [
      "<<<<<<< HEAD",
      "null",
      "[]",
      {},
      { ...RECORD, at: 1 },
      { ...RECORD, stage: null },
      { ...RECORD, target: undefined },
      { ...RECORD, fingerprints: null },
      { ...RECORD, fingerprints: ["sha256:1"] },
      { ...RECORD, fingerprints: { "docs/guide.md": 1 } },
      // Git cannot be asked for these paths.
      { ...RECORD, fingerprints: { "docs/\0guide.md": "sha256:1" } },
      { ...RECORD, fingerprints: { ["a".repeat(5000)]: "sha256:1" } },
    ]) {
      expect(gateRecords(text(line)), JSON.stringify(line)).toBeUndefined();
    }
  });
});
