import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { EQUIVALENT_FILE, readEquivalents } from "../../../src/measure/mutation.ts";

const ROOT = fileURLToPath(new URL("../../../../../", import.meta.url));

function read(file: string): string {
  return readFileSync(join(ROOT, file), "utf8");
}

describe("recorded equivalent mutants", () => {
  it("REQ-017/S-4/AC-1 the file is valid and holds the dispute.ts entry", () => {
    const { entries, problems } = readEquivalents(read(EQUIVALENT_FILE));
    expect(problems).toEqual([]);
    expect(entries).toHaveLength(1);
    const entry = entries[0];
    expect(entry?.file).toBe("packages/kernel/src/story/dispute.ts");
    expect(entry?.mutator).toBe("StringLiteral");
    expect(entry?.replacement).toBe('"Stryker was here!"');
    expect(entry?.reason.trim().length).toBeGreaterThanOrEqual(10);
  });

  it("REQ-017/S-4/AC-2 each entry names a line holding its mutated expression", () => {
    const { entries } = readEquivalents(read(EQUIVALENT_FILE));
    expect(entries.length).toBeGreaterThan(0);
    for (const entry of entries) {
      const line = read(entry.file).split("\n")[entry.line - 1];
      expect(line, `${entry.file}:${String(entry.line)}`).toContain('input.sources[first.file] ?? ""');
    }
  });
});
