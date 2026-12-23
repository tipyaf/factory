import { describe, expect, it } from "vitest";
import { expiredRawFiles, RAW_RETENTION_DAYS } from "../../../src/measure/record.ts";

const AT = "2026-12-31T12:00:00.000Z";
const EXPIRED = "run-20261201T115959999Z-0000.jsonl";

describe("REQ-057/S-4 raw outputs that expired", () => {
  it("REQ-057/S-4/AC-1 returns only the run file more than 30 days old", () => {
    const names = [
      "run-20261201T120000000Z-0000.jsonl",
      EXPIRED,
      "run-20261231T080000000Z-0000.jsonl",
      "notes.txt",
      "old.jsonl",
      "run-20261101T120000000Z-0000",
    ];
    expect(expiredRawFiles(names, AT)).toEqual([EXPIRED]);
    expect(RAW_RETENTION_DAYS).toBe(30);
  });

  it("REQ-057/S-4/AC-1 never returns a name that only contains an old run file name", () => {
    const names = [`x${EXPIRED}`, `${EXPIRED}.bak`, `../${EXPIRED}`, `${EXPIRED}\n`, "run-20261201T115959999Z-0000xjsonl", "run-20251301T120000000Z-0000.jsonl"];
    expect(expiredRawFiles(names, AT)).toEqual([]);
  });
});
