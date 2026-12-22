import { describe, expect, it } from "vitest";
import * as script from "../../../../../scripts/efficiency-report.ts";

type Row = Readonly<Record<string, unknown>>;

interface Records {
  readonly steps: readonly Row[];
  readonly runs: readonly Row[];
  readonly gates: readonly Row[];
}

type Measure = (records: Records, split: string) => unknown;
type FormatReport = (report: unknown) => string | readonly string[];

const { measure, formatReport } = script as unknown as { readonly measure: Measure; readonly formatReport: FormatReport };

const SPLIT = "2026-12-20T00:00:00Z";
const BEFORE = "2026-12-19T10:00:00.000Z";
const AFTER = "2026-12-21T10:00:00.000Z";

const LABELS = [
  "red stories",
  "precheck refusals",
  "red-gate refusals",
  "red attempt-2 runs",
  "specs stories gated",
  "specs verify runs",
  "specs verdict reuses",
];

function step(at: string, target: string, name: string, extra: Row = {}): Row {
  return { at, level: "story", target, step: name, ...extra };
}

function runRecord(at: string, target: string, name: string, attempt: number): Row {
  return { run_id: `run-${name}-${String(attempt)}`, at, level: "story", target, step: name, agent: "test-author", attempt, cost: null };
}

function gate(at: string, target: string, stage: string, extra: Row = {}): Row {
  return { at, level: target.includes("/") ? "story" : "request", stage, target, result: "pass", problems: [], fingerprints: {}, overridden: false, ...extra };
}

function report(records: Partial<Records>): string[] {
  const out = formatReport(measure({ steps: [], runs: [], gates: [], ...records }, SPLIT));
  const text = typeof out === "string" ? out : out.join("\n");
  return text.split("\n").map((line) => line.trim());
}

/** The lines of the block whose header starts with `name` (`before` or `from`), up to the next header. */
function block(lines: readonly string[], name: "before" | "from"): string[] {
  const start = lines.findIndex((line) => line.startsWith(`${name} ${SPLIT}`));
  expect(start).toBeGreaterThanOrEqual(0);
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => line.startsWith("before ") || line.startsWith("from ") || line.startsWith("skipped lines"));
  return end === -1 ? rest : rest.slice(0, end);
}

const RED_RECORDS: Partial<Records> = {
  steps: [
    step(BEFORE, "REQ-010/S-1", "red"),
    step(BEFORE, "REQ-010/S-1", "red_refused", { attempt: 1, precheck: true }),
    step(AFTER, "REQ-010/S-2", "red"),
    step(AFTER, "REQ-010/S-3", "red"),
    step(AFTER, "REQ-010/S-2", "red_refused", { attempt: 1, precheck: true }),
    step(AFTER, "REQ-010/S-3", "red_refused", { attempt: 1 }),
    step(AFTER, "REQ-010/S-2", "red"),
  ],
  runs: [
    runRecord(AFTER, "REQ-010/S-2", "red", 1),
    runRecord(AFTER, "REQ-010/S-2", "red", 2),
    runRecord(AFTER, "REQ-010/S-3", "red", 3),
    runRecord(AFTER, "REQ-010/S-3", "green", 2),
  ],
};

const SPECS_RECORDS: Partial<Records> = {
  gates: [
    gate(AFTER, "REQ-010/S-1", "specs"),
    gate(AFTER, "REQ-010/S-1", "specs", { verifier: { run_id: "run-y", reused_from: "run-x", items: [] } }),
    gate(AFTER, "REQ-010/S-2", "specs"),
    gate(AFTER, "REQ-010", "specs", { verifier: { run_id: "run-z", reused_from: "run-w", items: [] } }),
    gate(AFTER, "REQ-010/S-3", "design"),
  ],
  steps: [
    step(AFTER, "REQ-010/S-1", "verify", { run_id: "v1", stage: "specs", result: "pass" }),
    step(AFTER, "REQ-010/S-1", "verify", { run_id: "v2", stage: "specs", result: "pass" }),
    step(AFTER, "REQ-010/S-2", "verify", { run_id: "v3", stage: "specs", result: "pass" }),
    step(AFTER, "REQ-010", "verify", { run_id: "v4", stage: "specs", result: "pass" }),
    step(AFTER, "REQ-010/S-3", "verify", { run_id: "v5", stage: "design", result: "pass" }),
  ],
};

describe("efficiency report: measure and format", () => {
  it("REQ-050/S-2/AC-1 the from block counts red stories, refusals by flag and red runs of attempt 2 or more", () => {
    const from = block(report(RED_RECORDS), "from");
    expect(from).toContain("red stories: 2");
    expect(from).toContain("precheck refusals: 1 (5.0 per 10 stories)");
    expect(from).toContain("red-gate refusals: 1 (5.0 per 10 stories)");
    expect(from).toContain("red attempt-2 runs: 2 (10.0 per 10 stories)");
  });

  it("REQ-050/S-2/AC-1 the before block keeps the records earlier than the split apart", () => {
    const before = block(report(RED_RECORDS), "before");
    expect(before).toContain("red stories: 1");
    expect(before).toContain("precheck refusals: 1 (10.0 per 10 stories)");
    expect(before).toContain("red-gate refusals: 0 (0.0 per 10 stories)");
    expect(before).toContain("red attempt-2 runs: 0 (0.0 per 10 stories)");
  });

  it("REQ-050/S-2/AC-1 each block prints the seven lines in order", () => {
    const lines = report(RED_RECORDS);
    for (const name of ["before", "from"] as const) {
      const labels = block(lines, name)
        .filter((line) => line.includes(":"))
        .map((line) => line.slice(0, line.indexOf(":")));
      expect(labels).toEqual(LABELS);
    }
  });

  it("REQ-050/S-2/AC-2 the specs lines count story verify steps, stories gated and reused verdicts", () => {
    const from = block(report(SPECS_RECORDS), "from");
    expect(from).toContain("specs stories gated: 2");
    expect(from).toContain("specs verify runs: 3 (15.0 per 10 stories)");
    expect(from).toContain("specs verdict reuses: 1 (5.0 per 10 stories)");
  });

  it("REQ-050/S-2/AC-2 a block with no gated story prints n/a for the specs ratios", () => {
    const before = block(report(SPECS_RECORDS), "before");
    expect(before).toContain("specs stories gated: 0");
    const verifyRuns = before.find((line) => line.startsWith("specs verify runs:"));
    const reuses = before.find((line) => line.startsWith("specs verdict reuses:"));
    expect(verifyRuns).toMatch(/^specs verify runs: 0 \(n\/a\b/);
    expect(reuses).toMatch(/^specs verdict reuses: 0 \(n\/a\b/);
  });

  it("REQ-050/S-2/AC-2 a request-level specs gate alone gives no story and no ratio", () => {
    const records: Partial<Records> = {
      gates: [gate(AFTER, "REQ-010", "specs", { verifier: { run_id: "run-z", reused_from: "run-w", items: [] } })],
      steps: [step(AFTER, "REQ-010", "verify", { run_id: "v4", stage: "specs", result: "pass" })],
    };
    const from = block(report(records), "from");
    expect(from).toContain("specs stories gated: 0");
    expect(from.find((line) => line.startsWith("specs verify runs:"))).toMatch(/^specs verify runs: 0 \(n\/a\b/);
    expect(from.find((line) => line.startsWith("specs verdict reuses:"))).toMatch(/^specs verdict reuses: 0 \(n\/a\b/);
  });
});

describe("efficiency report: the window of the records", () => {
  it("REQ-050/S-2/AC-1 states the first record of each kind, so a diluted baseline is visible", () => {
    const early = "2026-12-01T00:00:00.000Z";
    const lines = report({
      steps: [
        step(BEFORE, "REQ-010/S-2", "red"),
        step(early, "REQ-010/S-1", "red"),
        step(AFTER, "REQ-010/S-2", "red_refused", { attempt: 1, precheck: true }),
        step(BEFORE, "REQ-010/S-2", "red_refused", { attempt: 1 }),
        step(BEFORE, "REQ-010/S-1", "verify", { run_id: "v1", stage: "specs", result: "pass" }),
      ],
    });
    expect(lines[0]).toBe(`first records: red steps ${early}, precheck refusals ${AFTER}, specs gates none, specs verify steps ${BEFORE}`);
    expect(lines[1]).toBe("a 'before' ratio mixes these windows when they differ");
  });
});
