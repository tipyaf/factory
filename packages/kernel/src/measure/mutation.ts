import { isMap, isScalar, isSeq, LineCounter, parseDocument, type Node } from "yaml";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";

export const EQUIVALENT_FILE = ".factory/mutation/equivalent.yaml";

const MIN_REASON = 10;

export interface Equivalent {
  readonly file: string;
  readonly line: number;
  readonly mutator: string;
  readonly replacement: string;
  readonly reason: string;
}

export interface MutationReport {
  readonly files: Readonly<
    Record<
      string,
      {
        readonly mutants: readonly {
          readonly mutatorName: string;
          readonly replacement?: string;
          readonly status: string;
          readonly location: { readonly start: { readonly line: number } };
        }[];
      }
    >
  >;
}

export interface MutationScore {
  readonly score: number;
  readonly counts: Readonly<Record<string, number>>;
  readonly equivalents: number;
  readonly problems: Problem[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isComplete(value: unknown): value is Equivalent {
  return (
    isRecord(value) &&
    typeof value["file"] === "string" &&
    typeof value["line"] === "number" &&
    Number.isInteger(value["line"]) &&
    typeof value["mutator"] === "string" &&
    typeof value["replacement"] === "string" &&
    typeof value["reason"] === "string"
  );
}

/** Reads the text of the equivalent mutants file. Pure. */
export function readEquivalents(text: string): { entries: Equivalent[]; problems: Problem[] } {
  const lineCounter = new LineCounter();
  const document = parseDocument(text.replace(/\r\n/g, "\n"), { lineCounter });
  const lineOf = (node: Node | null | undefined): number =>
    node?.range === undefined || node.range === null ? 1 : lineCounter.linePos(node.range[0]).line;
  const error = document.errors[0];
  if (error !== undefined) {
    return { entries: [], problems: [problem("EQUIVALENT_INVALID", error.message.split("\n")[0] ?? error.code, error.linePos?.[0].line ?? 1)] };
  }
  const root = document.contents;
  if (!isMap(root)) return { entries: [], problems: [problem("EQUIVALENT_INVALID", "the file must be a mapping with `format` and `mutants`", 1)] };
  const data = document.toJS() as Record<string, unknown>;
  const mutantsPair = root.items.find((pair) => isScalar(pair.key) && pair.key.value === "mutants");
  const items = mutantsPair?.value;
  if (data["format"] !== 1) return { entries: [], problems: [problem("EQUIVALENT_INVALID", "`format` must be 1", 1)] };
  if (!isSeq(items)) return { entries: [], problems: [problem("EQUIVALENT_INVALID", "`mutants` must be a list", lineOf(mutantsPair?.key))] };
  const values = data["mutants"] as unknown[];
  const entries: Equivalent[] = [];
  const problems: Problem[] = [];
  items.items.forEach((item, index) => {
    const line = lineOf(item);
    const value = values[index];
    if (!isComplete(value)) {
      problems.push(problem("EQUIVALENT_INVALID", "an entry needs `file`, `line`, `mutator`, `replacement` and `reason`", line));
    } else if (value.reason.trim().length < MIN_REASON) {
      problems.push(problem("EQUIVALENT_NO_REASON", `the reason must have at least ${String(MIN_REASON)} characters`, line));
    } else {
      entries.push(value);
    }
  });
  return { entries, problems };
}

/** Scores the report, leaving the matched equivalent mutants out. Pure. */
export function scoreMutants(report: MutationReport, equivalents: readonly Equivalent[]): MutationScore {
  const counts: Record<string, number> = {};
  const matched = new Set<Equivalent>();
  let equivalentCount = 0;
  for (const [file, content] of Object.entries(report.files)) {
    for (const mutant of content.mutants) {
      counts[mutant.status] = (counts[mutant.status] ?? 0) + 1;
      if (mutant.status !== "Survived" && mutant.status !== "NoCoverage") continue;
      const entry = equivalents.find(
        (e) =>
          e.file === file &&
          e.line === mutant.location.start.line &&
          e.mutator === mutant.mutatorName &&
          e.replacement === (mutant.replacement ?? ""),
      );
      if (entry === undefined) continue;
      matched.add(entry);
      equivalentCount += 1;
    }
  }
  const problems = equivalents
    .filter((entry) => !matched.has(entry))
    .map((entry) => ({
      ...problem("EQUIVALENT_STALE", `no surviving mutant matches ${entry.mutator} at line ${String(entry.line)}`, entry.line),
      path: entry.file,
    }));
  const detected = (counts["Killed"] ?? 0) + (counts["Timeout"] ?? 0);
  const valid = detected + (counts["Survived"] ?? 0) + (counts["NoCoverage"] ?? 0) - equivalentCount;
  return { score: valid === 0 ? 100 : (detected / valid) * 100, counts, equivalents: equivalentCount, problems };
}
