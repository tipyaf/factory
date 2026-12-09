import type { ProbeResult, ScenarioResult, ScenarioVerdict } from "./scenarios.ts";
import type { UsageComparison } from "./usage.ts";

export type ReportEntry =
  | { status: "skipped"; model: string }
  | { status: "ran"; model: string; result: ProbeResult; verdict: ScenarioVerdict; usage: UsageComparison };

export type Report = { date: string; engine: ReportEntry };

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

function scenarioCell(result: ScenarioResult): string {
  return result.pass ? "pass" : "fail";
}

function cells(entry: ReportEntry): string[] {
  if (entry.status === "skipped") {
    return ["claude-code", entry.model, ...Array<string>(7).fill("skipped")];
  }
  const { result, usage } = entry;
  return [
    "claude-code",
    entry.model,
    scenarioCell(result.toolCall),
    scenarioCell(result.streaming),
    scenarioCell(result.structuredOutput),
    usage.input.status,
    usage.cacheWrite.status,
    usage.cacheRead.status,
    usage.output.status,
  ];
}

function row(values: string[]): string {
  return `| ${values.map((value) => value.replaceAll("|", "\\|")).join(" | ")} |`;
}

export function buildReport(entry: ReportEntry, date: string): { document: Report; table: string } {
  const separator = row(HEADER.map(() => "---"));
  const table = [row(HEADER), separator, row(cells(entry))].join("\n");
  return { document: { date, engine: entry }, table };
}
