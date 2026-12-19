import { describe, expect, it } from "vitest";
import { parsePlan } from "../../../src/spec/plan.ts";
import type { Plan } from "../../../src/spec/plan.ts";
import type { Problem } from "../../../src/spec/read.ts";
import { renderPlanTables } from "../../../src/spec/plan-render.ts";

const BEFORE = "# Waves\n\nText before the table.\n\n";
const AFTER = "\nText after the table.\n";
const CLOSE = "<!-- /plan-table -->";

function open(name: string): string {
  return `<!-- plan-table: ${name} -->`;
}

function plan(lines: readonly string[]): Plan {
  const result = parsePlan(["format: 1", "lots:", ...lines].join("\n") + "\n");
  expect(result.problems).toEqual([]);
  if (result.plan === undefined) throw new Error("the fixture plan does not parse");
  return result.plan;
}

/** The cells of each table line between the markers of `name`, split on the pipes that are not escaped. */
function tableRows(text: string, name: string): string[][] {
  const lines = text.split("\n");
  const start = lines.indexOf(open(name));
  const end = lines.indexOf(CLOSE, start);
  expect(start).toBeGreaterThanOrEqual(0);
  expect(end).toBeGreaterThan(start);
  return lines
    .slice(start + 1, end)
    .filter((line) => line.trim().startsWith("|"))
    .map((line) => line.trim().split(/(?<!\\)\|/).slice(1, -1).map((cell) => cell.trim()));
}

const W2_PLAN = [
  '  - id: "2.1"',
  "    wave: W2",
  "    requests: [REQ-020]",
  "    estimate: { build_usd: 14.4, gates_usd: 1.7 }",
  '    summary: "Computed status"',
  '  - id: "2.2"',
  "    wave: W2",
  "    requests: [REQ-031]",
  '    depends_on: ["2.1"]',
  '    summary: "Plan tables"',
  "  - id: hotfix-REQ-026",
  "    wave: W2",
  "    lane: hotfix",
  "    requests: [REQ-026]",
  '    summary: "Sandbox a|b"',
];

const W0_PLAN = [
  '  - id: "0.1"',
  "    wave: W0",
  "    requests: [REQ-001]",
  '    summary: "Toolchain"',
  '  - id: "0.2"',
  "    wave: W0",
  "    requests: [REQ-002]",
  '    summary: "Spec format"',
];

const W1_PLAN = ['  - id: "1.0"', "    wave: W1", "    requests: [REQ-006]", '    summary: "Kernel fixes"'];

const OLD_TABLE = "| Lot | Request | Stories |\n|---|---|---|\n| 9.9 | REQ-099 Old row | 1 |\n";

describe("REQ-044/S-2 renderPlanTables", () => {
  it("REQ-044/S-2/AC-1 renders the W2 table from the plan in plan order and keeps the text around the markers", () => {
    const doc = `${BEFORE}${open("W2")}\n${OLD_TABLE}${CLOSE}\n${AFTER}`;
    const result = renderPlanTables(doc, plan(W2_PLAN), { "REQ-020": 6, "REQ-026": 8 });
    expect(result.problems).toEqual([]);
    expect(result.text.startsWith(`${BEFORE}${open("W2")}\n`)).toBe(true);
    expect(result.text.endsWith(`${CLOSE}\n${AFTER}`)).toBe(true);
    expect(result.text).not.toContain("REQ-099");
    const rows = tableRows(result.text, "W2");
    expect(rows[0]).toEqual(["Lot", "Request", "Stories", "Depends on", "Estimate (USD)"]);
    expect(rows[1]?.every((cell) => /^:?-+:?$/.test(cell))).toBe(true);
    expect(rows.slice(2)).toEqual([
      ["2.1", "REQ-020 Computed status", "6", "—", "14.4 + 1.7"],
      ["2.2", "REQ-031 Plan tables", "at specs", "2.1", "—"],
      ["hotfix", "REQ-026 Sandbox a\\|b", "8", "—", "—"],
    ]);
  });

  it("REQ-044/S-2/AC-2 renders a table with no dependency and no estimate in three columns", () => {
    const doc = `${BEFORE}${open("W0")}\n${CLOSE}\n${AFTER}`;
    const result = renderPlanTables(doc, plan(W0_PLAN), { "REQ-001": 3, "REQ-002": 4 });
    expect(result.problems).toEqual([]);
    const rows = tableRows(result.text, "W0");
    expect(rows[0]).toEqual(["Lot", "Request", "Stories"]);
    expect(rows.slice(2)).toEqual([
      ["0.1", "REQ-001 Toolchain", "3"],
      ["0.2", "REQ-002 Spec format", "4"],
    ]);
  });

  it("REQ-044/S-2/AC-2 refuses a plan table with no marker and a marker that names no table, leaving the document unchanged", () => {
    const missing = `${BEFORE}${open("W0")}\n${OLD_TABLE}${CLOSE}\n${AFTER}`;
    const missingResult = renderPlanTables(missing, plan([...W0_PLAN, ...W1_PLAN]), { "REQ-001": 3, "REQ-002": 4, "REQ-006": 2 });
    expect(missingResult.problems.map((problem: Problem) => problem.code)).toContain("PLAN_TABLE_MISSING");
    expect(missingResult.text).toBe(missing);

    const unknown = `${BEFORE}${open("W0")}\n${OLD_TABLE}${CLOSE}\n\n${open("W9")}\n${OLD_TABLE}${CLOSE}\n${AFTER}`;
    const unknownResult = renderPlanTables(unknown, plan(W0_PLAN), { "REQ-001": 3, "REQ-002": 4 });
    expect(unknownResult.problems.map((problem: Problem) => problem.code)).toContain("PLAN_TABLE_UNKNOWN");
    expect(unknownResult.text).toBe(unknown);
  });

  it("REQ-044/S-2/AC-2 refuses an opening marker without its closing line and nested markers, leaving the document unchanged", () => {
    const unclosed = `${BEFORE}${open("W0")}\n${OLD_TABLE}${AFTER}`;
    const unclosedResult = renderPlanTables(unclosed, plan(W0_PLAN), { "REQ-001": 3, "REQ-002": 4 });
    expect(unclosedResult.problems.map((problem: Problem) => problem.code)).toContain("PLAN_TABLE_MARKER");
    expect(unclosedResult.text).toBe(unclosed);

    const nested = `${BEFORE}${open("W0")}\n${open("W1")}\n${OLD_TABLE}${CLOSE}\n${CLOSE}\n${AFTER}`;
    const nestedResult = renderPlanTables(nested, plan([...W0_PLAN, ...W1_PLAN]), { "REQ-001": 3, "REQ-002": 4, "REQ-006": 2 });
    expect(nestedResult.problems.map((problem: Problem) => problem.code)).toContain("PLAN_TABLE_MARKER");
    expect(nestedResult.text).toBe(nested);
  });

  it("REQ-044/S-2/AC-1 renders the table between markers whose plan table name holds a space", () => {
    const lots = ['  - id: "2.1"', "    wave: W2", '    table: "lot 2.0"', "    requests: [REQ-020]", '    summary: "Fixes"'];
    const doc = `${BEFORE}${open("lot 2.0")}\n${OLD_TABLE}${CLOSE}\n${AFTER}`;
    const result = renderPlanTables(doc, plan(lots), { "REQ-020": 6 });
    expect(result.problems).toEqual([]);
    expect(result.text.startsWith(`${BEFORE}${open("lot 2.0")}\n`)).toBe(true);
    expect(result.text.endsWith(`${CLOSE}\n${AFTER}`)).toBe(true);
    expect(tableRows(result.text, "lot 2.0").slice(2)).toEqual([["2.1", "REQ-020 Fixes", "6"]]);
  });
});
