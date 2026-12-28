import type { Outcome } from "../rules/boundary.ts";
import { ledgerOf, ledgerText, openStories } from "../rules/ledger.ts";
import { ratesText } from "../rules/model-errors.ts";
import { judgeCopy } from "./alerts.ts";
import { missingStories } from "./facts.ts";
import { readWithList } from "./usage.ts";

export const NO_ERRORS = { entries: null, advisory: null };

interface Options {
  readonly folder: string;
  readonly home: string;
  readonly open: boolean;
  readonly byModel: boolean;
}

export function runErrors({ open, byModel, ...folders }: Options): Outcome {
  const copy = readWithList(folders, (database) => database.errorRows());
  if ("problems" in copy) return { values: byModel ? { agents: null } : NO_ERRORS, text: "", problems: copy.problems };
  const { read, listed } = copy;
  const { causes, projects, rates } = judgeCopy(read, listed, null);
  if (byModel) return { values: { agents: rates }, text: ratesText(rates), problems: [] };
  const input = { ...read.records, causes };
  const facts = openStories(ledgerOf({ ...input, facts: [] })).map(({ project, request, stories }) => {
    const checkouts = projects.find((candidate) => candidate.project === project)?.checkouts ?? [];
    return { project, request, dropped: missingStories(checkouts, project, request, stories) };
  });
  const all = ledgerOf({ ...input, facts });
  const advisory = all.filter(({ state }) => state === "advisory").length;
  const entries = open ? all.filter(({ state }) => state === "open") : all;
  return { values: { entries, advisory }, text: ledgerText(entries), problems: [] };
}
