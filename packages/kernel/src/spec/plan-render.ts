import type { Plan, PlanLot } from "./plan.ts";
import type { Problem } from "./read.ts";

export interface PlanRender {
  readonly text: string;
  readonly problems: readonly Problem[];
}

const OPEN = /^<!-- plan-table: (\S(?:.*\S)?) -->$/;
const CLOSE = "<!-- /plan-table -->";
const AT_SPECS = "at specs";
const NONE = "—";

interface Block {
  readonly name: string;
  /** Index of the opening line. */
  readonly open: number;
  /** Index of the closing line. */
  readonly close: number;
}

const escapeCell = (text: string): string => text.replace(/\s*[\r\n]+\s*/g, " ").replaceAll("|", "\\|");

function storiesCell(lot: PlanLot, stories: Readonly<Record<string, number>>): string {
  if (lot.requests.length === 0) return AT_SPECS;
  let total = 0;
  for (const request of lot.requests) {
    const count = stories[request];
    if (count === undefined) return AT_SPECS;
    total += count;
  }
  return String(total);
}

function requestCell(lot: PlanLot): string {
  return escapeCell(lot.requests.length === 0 ? lot.summary : `${lot.requests.join(", ")} ${lot.summary}`);
}

function estimateCell(lot: PlanLot): string {
  if (lot.estimate !== undefined) return `${String(lot.estimate.buildUsd)} + ${String(lot.estimate.gatesUsd)}`;
  return lot.requests.length === 0 ? AT_SPECS : NONE;
}

function renderTable(lots: readonly PlanLot[], stories: Readonly<Record<string, number>>): string[] {
  const wide = lots.some((lot) => lot.dependsOn.length > 0 || lot.estimate !== undefined);
  const row = (cells: readonly string[]): string => `| ${cells.slice(0, wide ? 5 : 3).join(" | ")} |`;
  const lines = [
    row(["Lot", "Request", "Stories", "Depends on", "Estimate (USD)"]),
    row(["---", "---", "---", "---", "---"]).replaceAll(" ", ""),
  ];
  for (const lot of lots) {
    lines.push(
      row([
        lot.lane === "hotfix" ? "hotfix" : lot.id,
        requestCell(lot),
        storiesCell(lot, stories),
        lot.dependsOn.length === 0 ? NONE : lot.dependsOn.join(", "),
        estimateCell(lot),
      ]),
    );
  }
  return lines;
}

/** Replaces the content of each `plan-table` marker pair of `doc` with the table of the plan's lots of that name. */
export function renderPlanTables(doc: string, plan: Plan, stories: Readonly<Record<string, number>>): PlanRender {
  const lines = doc.split("\n");
  const problems: Problem[] = [];
  const blocks: Block[] = [];
  let open: { name: string; index: number } | undefined;
  lines.forEach((raw, index) => {
    const line = raw.trim();
    const opening = OPEN.exec(line);
    if (opening !== null) {
      if (open !== undefined) {
        problems.push({ code: "PLAN_TABLE_MARKER", message: `the marker ${open.name} is not closed before the marker ${opening[1] ?? ""}`, line: index + 1 });
      }
      open = { name: opening[1] ?? "", index };
    } else if (line === CLOSE) {
      if (open === undefined) {
        problems.push({ code: "PLAN_TABLE_MARKER", message: "a closing marker has no opening marker", line: index + 1 });
      } else {
        blocks.push({ name: open.name, open: open.index, close: index });
        open = undefined;
      }
    }
  });
  if (open !== undefined) {
    problems.push({ code: "PLAN_TABLE_MARKER", message: `the marker ${open.name} has no closing line`, line: open.index + 1 });
  }

  const tables = [...new Set(plan.lots.map((lot) => lot.table))];
  for (const table of tables) {
    if (!blocks.some((block) => block.name === table)) {
      problems.push({ code: "PLAN_TABLE_MISSING", message: `the plan table ${table} has no marker pair`, line: 1 });
    }
  }
  for (const block of blocks) {
    if (!tables.includes(block.name)) {
      problems.push({ code: "PLAN_TABLE_UNKNOWN", message: `the marker ${block.name} names no table of the plan`, line: block.open + 1 });
    }
  }
  if (problems.length > 0) return { text: doc, problems };

  const out: string[] = [];
  let at = 0;
  for (const block of [...blocks].sort((a, b) => a.open - b.open)) {
    out.push(...lines.slice(at, block.open + 1));
    out.push(...renderTable(plan.lots.filter((lot) => lot.table === block.name), stories));
    at = block.close;
  }
  out.push(...lines.slice(at));
  return { text: out.join("\n"), problems };
}
