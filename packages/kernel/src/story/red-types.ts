import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";

export interface TscDiagnostic {
  readonly file: string;
  readonly line: number;
  readonly code: string;
  readonly message: string;
}

const TSC_LINE = /^(.+?)\((\d+),\d+\): error (TS\d+): (.*)$/;

/** Codes the story's code can still resolve: a missing module or export, an unknown member, a mismatched argument or type. */
const RESOLVABLE = new Set(["TS2305", "TS2307", "TS2322", "TS2339", "TS2345", "TS2353", "TS2551", "TS2554", "TS2555", "TS2561", "TS2724", "TS2739", "TS2740", "TS2741", "TS2820"]);

/** One diagnostic per `<file>(<line>,<column>): error TS<n>: <message>` line of `tsc --pretty false`. Pure. */
export function parseTscOutput(text: string): TscDiagnostic[] {
  const diagnostics: TscDiagnostic[] = [];
  for (const row of text.split("\n")) {
    const match = TSC_LINE.exec(row.trimEnd());
    if (match === null) continue;
    diagnostics.push({ file: match[1] ?? "", line: Number(match[2]), code: match[3] ?? "", message: match[4] ?? "" });
  }
  return diagnostics;
}

/** The type errors of the test files that are the test author's: not those the story's code can still resolve. Pure. */
export function redTypeProblems(input: { readonly diagnostics: readonly TscDiagnostic[]; readonly testFiles: readonly string[]; readonly extending: readonly string[] }): Problem[] {
  return input.diagnostics
    .filter((item) => input.testFiles.includes(item.file) && !(input.extending.includes(item.file) && RESOLVABLE.has(item.code)))
    .map((item) => ({ ...problem("RED_TYPECHECK", `${item.file}:${String(item.line)} ${item.code}: ${item.message}`, 1), path: item.file }));
}
