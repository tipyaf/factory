import { describe, expect, it } from "vitest";
import { gateRecords } from "../../../src/check/review-run.ts";
import { parseJsonLines } from "../../../src/state/records.ts";

const RECORD = { at: "2026-12-25T00:00:00.000Z", level: "L0", stage: "specs", target: "REQ-010/S-1", result: "pass", problems: [], fingerprints: {}, overridden: false };
const LINE = JSON.stringify(RECORD);
const TWO = `${LINE}\n${LINE}\n`;
const CUT = LINE.slice(0, 40);

describe("parseJsonLines", () => {
  it("REQ-074/S-5/AC-1 leaves out a torn last line, and stops at any other line that is not JSON, with its number", () => {
    expect(parseJsonLines(TWO), "whole").toEqual([RECORD, RECORD]);
    expect(parseJsonLines(TWO + CUT), "torn").toEqual([RECORD, RECORD]);
    expect(parseJsonLines(TWO + LINE), "no newline").toEqual([RECORD, RECORD, RECORD]);
    expect(() => parseJsonLines(`${LINE}\n${CUT}\n${LINE}\n`), "middle").toThrow(/\b2\b/);
    // Only the text after the last newline can be torn: the line before it is judged as any other.
    expect(() => parseJsonLines(`${LINE}\n${CUT}\n${CUT}`), "middle, then torn").toThrow(/\b2\b/);
    expect(() => parseJsonLines(`${TWO}${CUT}\n`), "ended by a newline").toThrow(/\b3\b/);
    // JSON that is not an object is no record: a cut write can leave it too.
    for (const text of ["2", "null", "[]", '"at"']) expect(parseJsonLines(TWO + text), text).toEqual([RECORD, RECORD]);
  });

  it("REQ-074/S-5/AC-1 a change under check stays strict: the torn line that the reader leaves out is refused there", () => {
    expect(parseJsonLines(TWO + CUT)).toEqual([RECORD, RECORD]);
    expect(gateRecords(TWO + LINE)).toEqual([RECORD, RECORD, RECORD]);
    expect(gateRecords(TWO + CUT)).toBeUndefined();
  });
});
