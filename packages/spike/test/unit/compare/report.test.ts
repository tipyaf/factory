import { describe, expect, it } from "vitest";
import { buildReport } from "../../../src/compare/report.ts";
import { compareUsage } from "../../../src/compare/usage.ts";

type Entry = Parameters<typeof buildReport>[0];

const MODEL = "claude-sonnet-5-5";
const DATE = "2026-12-09";

const HEADER = [
  "engine",
  "model",
  "tool call",
  "streaming",
  "structured output",
  "input",
  "cache write",
  "cache read",
  "output",
];

/** The cells of a Markdown table row, trimmed, without the outer pipes; an escaped pipe (`\\|`) stays in its cell. */
function cells(row: string): string[] {
  return row
    .trim()
    .replace(/^\|/, "")
    .replace(/(?<!\\)\|$/, "")
    .split(/(?<!\\)\|/)
    .map((cell) => cell.trim());
}

/** The table rows that are not the Markdown separator row (`|---|---|`). */
function contentRows(table: string): string[] {
  return table
    .split("\n")
    .filter((line) => line.trim().startsWith("|"))
    .filter((line) => !/^\|[\s|:-]+\|$/.test(line.trim()));
}

function ranEntry(streamingPass: boolean): Entry {
  const library = { input: 12, cacheWrite: 300, cacheRead: 40, output: 9 };
  const engine = { input: 12, cacheWrite: 300, cacheRead: 41, output: 9 };
  return {
    status: "ran",
    model: MODEL,
    result: {
      toolCall: { pass: true },
      streaming: streamingPass ? { pass: true } : { pass: false, message: "no text chunk arrived" },
      structuredOutput: { pass: true },
      usage: { library, engine: null },
    },
    verdict: streamingPass ? { status: "pass" } : { status: "fail", failing: ["streaming"] },
    usage: compareUsage(library, engine),
  };
}

describe("buildReport", () => {
  it("REQ-013/S-4/AC-2 builds a header row and one engine row with pass three times and the cache read mismatch", () => {
    const { table } = buildReport(ranEntry(true), DATE);
    const rows = contentRows(table);
    expect(rows).toHaveLength(2);
    const header = cells(rows[0] ?? "");
    const row = cells(rows[1] ?? "");
    expect(header).toEqual(HEADER);
    expect(row).toHaveLength(9);
    expect(row[0]).toBe("claude-code");
    expect(row[1]).toBe(MODEL);
    expect(row.slice(2, 5)).toEqual(["pass", "pass", "pass"]);
    expect(row.slice(5)).toEqual(["match", "match", "mismatch", "match"]);
    expect(row.filter((cell) => cell === "pass")).toHaveLength(3);
  });

  it("REQ-013/S-4/AC-2 shows fail for a failing scenario and returns the document with the date and the engine", () => {
    const entry = ranEntry(false);
    const { document, table } = buildReport(entry, DATE);
    const row = cells(contentRows(table)[1] ?? "");
    expect(row.slice(2, 5)).toEqual(["pass", "fail", "pass"]);
    expect(document).toEqual({ date: DATE, engine: entry });
  });

  it("REQ-013/S-4/AC-2 shows skipped in every result column when the engine was skipped, keeping a pipe in the model inside its cell", () => {
    const entry: Entry = { status: "skipped", model: "claude|sonnet" };
    const { document, table } = buildReport(entry, DATE);
    const row = cells(contentRows(table)[1] ?? "");
    expect(row).toHaveLength(9);
    expect(row[0]).toBe("claude-code");
    expect(row[1]).toContain("claude");
    expect(row[1]).toContain("sonnet");
    expect(row.slice(2)).toEqual(Array<string>(7).fill("skipped"));
    expect(document).toEqual({ date: DATE, engine: entry });
  });
});
