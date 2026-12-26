import type { RunRecord } from "@factory/kernel/src/measure/record.ts";
import type { Problem } from "@factory/kernel/src/spec/read.ts";
import { type CoreDatabase, openCopy } from "../db/database.ts";
import { parseRun, type Outcome, type UnreadReason } from "../rules/boundary.ts";
import { groupTotals, targetOf, type RequestFacts } from "../rules/groups.ts";
import { limitsOf, usageText } from "../rules/usage.ts";
import { readFacts, type FactsCheckout } from "./facts.ts";

export const NO_USAGE = { groups: null, limits: null, facts: null, unread: null };

interface Project {
  readonly project: string;
  readonly runs: readonly RunRecord[];
  readonly checkouts: readonly FactsCheckout[];
}

function readCopy(database: CoreDatabase): { readonly projects: readonly Project[] } | { readonly problems: readonly Problem[] } {
  const copy = database.copyState();
  if ("problems" in copy) return copy;
  const listed = database.projectRows();
  if ("problems" in listed) return listed;
  const projects: Project[] = [];
  for (const { key } of listed.projects) {
    const read = database.recordRows({ project: key, kind: "runs", target: null, before: null, limit: null });
    if ("problems" in read) return read;
    const runs = (read.records ?? []).flatMap((row) => parseRun(row) ?? []);
    projects.push({ project: key, runs, checkouts: copy.checkouts.filter((checkout) => checkout.project === key) });
  }
  return { projects };
}

function report(projects: readonly Project[]): Outcome {
  const requests: RequestFacts[] = [];
  const facts: { project: string; request: string; from: string }[] = [];
  const unread: { project: string; request: string; reason: UnreadReason }[] = [];
  for (const { project, runs, checkouts } of projects) {
    for (const request of new Set(runs.flatMap((run) => targetOf(run.target)?.request ?? []))) {
      const read = readFacts(checkouts, project, request);
      if (read === undefined) continue;
      if ("reason" in read) unread.push({ project, request, reason: read.reason });
      else {
        requests.push(read.facts);
        facts.push({ project, request, from: read.from });
      }
    }
  }
  const groups = groupTotals(projects, requests);
  const limits = limitsOf({ projects, now: new Date().toISOString() });
  return { values: { groups, limits, facts, unread }, text: usageText(groups, limits), problems: [] };
}

export function runUsage({ folder, home }: { readonly folder: string; readonly home: string }): Outcome {
  const refused = (problems: readonly Problem[]): Outcome => ({ values: NO_USAGE, text: "", problems });
  const opened = openCopy({ folder, home });
  if (!opened.ok) return refused(opened.problems);
  let read: ReturnType<typeof readCopy>;
  let closing: Problem[];
  try {
    read = readCopy(opened.database);
  } finally {
    closing = opened.database.close();
  }
  if ("problems" in read) return refused([...read.problems, ...closing]);
  return closing.length > 0 ? refused(closing) : report(read.projects);
}
