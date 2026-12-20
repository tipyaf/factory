import { isMap, isScalar, isSeq, LineCounter, parseDocument, type Node } from "yaml";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";

export const EQUIVALENT_FILE = ".factory/mutation/equivalent.yaml";

const MIN_REASON = 10;

export interface Equivalent {
  readonly file: string;
  readonly line?: number | undefined;
  readonly text: string;
  readonly mutator: string;
  readonly replacement: string;
  readonly reason: string;
}

export interface MutationReport {
  readonly files: Readonly<
    Record<
      string,
      {
        readonly source?: string;
        readonly mutants: readonly {
          readonly mutatorName: string;
          readonly replacement?: string;
          readonly status: string;
          readonly location: {
            readonly start: { readonly line: number; readonly column?: number };
            readonly end?: { readonly line: number; readonly column?: number };
          };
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
    (value["line"] === undefined || (typeof value["line"] === "number" && Number.isInteger(value["line"]))) &&
    typeof value["text"] === "string" &&
    value["text"].length > 0 &&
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
      problems.push(problem("EQUIVALENT_INVALID", "an entry needs file, text, mutator, replacement and reason", line));
    } else if (value.reason.trim().length < MIN_REASON) {
      problems.push(problem("EQUIVALENT_NO_REASON", `the reason must have at least ${String(MIN_REASON)} characters`, line));
    } else {
      entries.push(value);
    }
  });
  return { entries, problems };
}

interface Survivor {
  readonly mutator: string;
  readonly replacement: string;
  readonly line: number;
  readonly lineText: string;
  taken: boolean;
}

function survivorsOf(content: MutationReport["files"][string], lines: readonly string[]): Survivor[] {
  return content.mutants
    .filter((mutant) => mutant.status === "Survived" || mutant.status === "NoCoverage")
    .map((mutant) => ({
      mutator: mutant.mutatorName,
      replacement: mutant.replacement ?? "",
      line: mutant.location.start.line,
      lineText: (lines[mutant.location.start.line - 1] ?? "").trim(),
      taken: false,
    }));
}

/** Scores the report, leaving the matched equivalent mutants out. Pure. */
export function scoreMutants(report: MutationReport, equivalents: readonly Equivalent[]): MutationScore {
  const counts: Record<string, number> = {};
  for (const content of Object.values(report.files)) {
    for (const mutant of content.mutants) counts[mutant.status] = (counts[mutant.status] ?? 0) + 1;
  }
  const lineCache = new Map<string, string[]>();
  const survivorCache = new Map<string, Survivor[]>();
  let equivalentCount = 0;
  const problems: Problem[] = [];
  for (const entry of equivalents) {
    const content = report.files[entry.file];
    const stale = (): void => {
      problems.push({
        ...problem("EQUIVALENT_STALE", `no surviving mutant matches ${entry.mutator} on "${entry.text}"`, entry.line ?? 1),
        path: entry.file,
      });
    };
    if (content?.source === undefined) {
      stale();
      continue;
    }
    let lines = lineCache.get(entry.file);
    let survivors = survivorCache.get(entry.file);
    if (lines === undefined || survivors === undefined) {
      lines = content.source.split(/\r?\n/);
      survivors = survivorsOf(content, lines);
      lineCache.set(entry.file, lines);
      survivorCache.set(entry.file, survivors);
    }
    const occurrences = lines.filter((line) => line.trim() === entry.text).length;
    if (occurrences > 1 && entry.line === undefined) {
      problems.push({
        ...problem("EQUIVALENT_AMBIGUOUS", `"${entry.text}" appears ${String(occurrences)} times in ${entry.file}: add the line of the mutant to exempt`, 1),
        path: entry.file,
      });
      continue;
    }
    const found = survivors.find(
      (m) =>
        !m.taken &&
        m.mutator === entry.mutator &&
        m.replacement === entry.replacement &&
        m.lineText === entry.text &&
        (occurrences <= 1 || m.line === entry.line),
    );
    if (found === undefined) {
      stale();
      continue;
    }
    found.taken = true;
    equivalentCount += 1;
  }
  const detected = (counts["Killed"] ?? 0) + (counts["Timeout"] ?? 0);
  const valid = detected + (counts["Survived"] ?? 0) + (counts["NoCoverage"] ?? 0) - equivalentCount;
  return { score: valid === 0 ? 100 : (detected / valid) * 100, counts, equivalents: equivalentCount, problems };
}
