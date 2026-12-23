import type { Problem } from "@factory/kernel/src/spec/read.ts";
import { type CoreDatabase, openCopy } from "../db/database.ts";
import type { Outcome } from "../rules/boundary.ts";
import { copyStatus, reportedCheckouts, type CopyState, type CopyStatus, type ReportedCheckout, type StatusReport } from "../rules/status.ts";
import { readSources } from "./importer.ts";

const LIMIT = "With no fetch, this commit can be behind GitHub.";

export const UNKNOWN_STATUS = { state: null, epoch: null, lastImport: null, checkouts: [] };

function textOf(state: CopyStatus["state"], checkouts: readonly ReportedCheckout[]): string {
  const lines = checkouts.map(
    ({ path, importedCommit, currentCommit }) => `${path}: imported ${importedCommit ?? "unknown"}, now ${currentCommit ?? "unknown"}`,
  );
  return [state, ...lines, LIMIT].join("\n");
}

function reportOf(copy: CopyState | undefined, checkouts: readonly ReportedCheckout[], { state, reasons }: CopyStatus): StatusReport {
  return { state, epoch: copy?.epoch ?? null, lastImport: copy?.lastImport ?? null, checkouts, problems: reasons };
}

function unknownReport(problems: readonly Problem[]): StatusReport {
  return reportOf(undefined, [], { state: "failed", reasons: problems });
}

export function statusReport({ database, folder }: { readonly database: CoreDatabase; readonly folder: string }): StatusReport {
  const copy = database.copyState();
  if ("problems" in copy) return unknownReport(copy.problems);
  const sources = readSources(folder);
  const now = "problems" in sources ? { problems: sources.problems } : { checkouts: sources.content.checkouts };
  return reportOf(copy, reportedCheckouts(copy.checkouts, sources.observed), copyStatus({ copy, now }));
}

function outcomeOf({ problems, ...values }: StatusReport): Outcome {
  return { values, text: textOf(values.state, values.checkouts), problems };
}

export function runStatus({ folder, home }: { readonly folder: string; readonly home: string }): Outcome {
  const opened = openCopy({ folder, home });
  if (!opened.ok) return outcomeOf(unknownReport(opened.problems));
  let report: StatusReport;
  let closing: Problem[];
  try {
    report = statusReport({ database: opened.database, folder });
  } finally {
    closing = opened.database.close();
  }
  if (closing.length === 0) return outcomeOf(report);
  // A report without an epoch is one whose copy could not be read: its problems are kept.
  return outcomeOf(unknownReport([...(report.epoch === null ? report.problems : []), ...closing]));
}
