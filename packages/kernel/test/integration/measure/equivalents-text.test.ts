import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { EQUIVALENT_FILE, readEquivalents } from "../../../src/measure/mutation.ts";
import { repoRoot } from "../../support/temp-workspace.ts";

function trimmedLines(file: string): string[] {
  return readFileSync(join(repoRoot, file), "utf8")
    .split("\n")
    .map((line) => line.trim());
}

function indexOf(line: number | undefined): number {
  return (line ?? 0) - 1;
}

describe("REQ-049/S-7 the recorded equivalents carry the text of their line", () => {
  it("REQ-049/S-7/AC-5 each of the 68 entries holds a line of its file, and its line when the text repeats", () => {
    const { entries, problems } = readEquivalents(readFileSync(join(repoRoot, EQUIVALENT_FILE), "utf8"));
    expect(problems).toEqual([]);
    expect(entries).toHaveLength(68);
    for (const entry of entries) {
      const where = `${entry.file}:${String(entry.line)} ${entry.mutator} ${entry.replacement}`;
      expect(typeof entry.text, where).toBe("string");
      expect(entry.text, where).not.toBe("");
      const lines = trimmedLines(entry.file);
      const count = lines.filter((line) => line === entry.text).length;
      expect(count, where).toBeGreaterThanOrEqual(1);
      if (count > 1) {
        expect(Number.isInteger(entry.line), where).toBe(true);
        expect(lines[indexOf(entry.line)], where).toBe(entry.text);
      }
    }
  });
});
