import type { Problem } from "@factory/kernel/src/spec/read.ts";
import { openCopy } from "../db/database.ts";
import type { Outcome } from "../rules/boundary.ts";
import { copyStatus, reportedCheckouts, type CopyState, type CopyStatus, type ReportedCheckout } from "../rules/status.ts";
import { readSources } from "./importer.ts";

const LIMIT = "With no fetch, this commit can be behind GitHub.";

export const UNKNOWN_STATUS = { state: null, epoch: null, lastImport: null, checkouts: [] };

function textOf(state: CopyStatus["state"], checkouts: readonly ReportedCheckout[]): string {
  const lines = checkouts.map(
    ({ path, importedCommit, currentCommit }) => `${path}: imported ${importedCommit ?? "unknown"}, now ${currentCommit ?? "unknown"}`,
  );
  return [state, ...lines, LIMIT].join("\n");
}

function outcomeOf(copy: CopyState | undefined, checkouts: readonly ReportedCheckout[], { state, reasons }: CopyStatus): Outcome {
  const values = { state, epoch: copy?.epoch ?? null, lastImport: copy?.lastImport ?? null, checkouts };
  return { values, text: textOf(state, checkouts), problems: reasons };
}

function unknownCopy(problems: readonly Problem[]): Outcome {
  return outcomeOf(undefined, [], { state: "failed", reasons: problems });
}

export function runStatus({ folder, home }: { readonly folder: string; readonly home: string }): Outcome {
  const opened = openCopy({ folder, home });
  if (!opened.ok) return unknownCopy(opened.problems);
  let copy: ReturnType<typeof opened.database.copyState>;
  let closing: Problem[];
  try {
    copy = opened.database.copyState();
  } finally {
    closing = opened.database.close();
  }
  if ("problems" in copy || closing.length > 0) return unknownCopy([...("problems" in copy ? copy.problems : []), ...closing]);
  const sources = readSources(folder);
  const now = "problems" in sources ? { problems: sources.problems } : { checkouts: sources.content.checkouts };
  return outcomeOf(copy, reportedCheckouts(copy.checkouts, sources.observed), copyStatus({ copy, now }));
}
