import type { UsageProject } from "../db/database.ts";
import { alertsOf, alertsText, type ImportRow } from "../rules/alerts.ts";
import type { LedgerRows, Outcome } from "../rules/boundary.ts";
import { ledgerOf } from "../rules/ledger.ts";
import { modelRates } from "../rules/model-errors.ts";
import { limitsOf } from "../rules/usage.ts";
import { readProjectFacts, readWithList } from "./usage.ts";

export const NO_ALERTS = { causes: null, not_compared: null };

interface Options {
  readonly folder: string;
  readonly home: string;
  readonly digest: { readonly since: string | null } | null;
}

/** Every cause of the copy, the cleared ones too, with the runs they were judged from and the rates of the models. */
export function judgeCopy(
  read: { readonly projects: readonly UsageProject[]; readonly imports: readonly ImportRow[]; readonly records: LedgerRows },
  listed: readonly string[],
  digest: Options["digest"],
) {
  const { projects, requests } = readProjectFacts(read.projects, listed);
  const now = new Date().toISOString();
  // The causes and the dropped stories change no entry that counts for a model.
  const entries = ledgerOf({ ...read.records, causes: [], facts: [] });
  const rates = modelRates({ runs: projects, facts: requests, entries, now });
  const models = rates.filter(({ faulty }) => faulty);
  const judged = alertsOf({ runs: projects, facts: requests, imports: read.imports, limits: limitsOf({ projects, now }), models, now, digest });
  return { ...judged, projects, rates };
}

export function runAlerts({ digest, ...folders }: Options): Outcome {
  const copy = readWithList(folders, (database) => database.errorRows());
  if ("problems" in copy) return { values: NO_ALERTS, text: "", problems: copy.problems };
  const { read, listed } = copy;
  const judged = judgeCopy(read, listed, digest);
  const causes = digest === null ? judged.causes.filter(({ state }) => state === "active") : judged.causes;
  return { values: { causes, not_compared: judged.not_compared }, text: alertsText(causes), problems: [] };
}
