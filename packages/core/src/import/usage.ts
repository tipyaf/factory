import type { Problem } from "@factory/kernel/src/spec/read.ts";
import { openCopy, type UsageProject } from "../db/database.ts";
import { parseUsageRun, type Outcome, type UnreadReason } from "../rules/boundary.ts";
import { groupTotals, listedOrder, targetOf, type RequestFacts } from "../rules/groups.ts";
import { limitsOf, usageText } from "../rules/usage.ts";
import { readFacts } from "./facts.ts";
import { readList } from "./sources.ts";

export const NO_USAGE = { groups: null, limits: null, facts: null, unread: null };

function report(copied: readonly UsageProject[], listed: readonly string[]): Outcome {
  const projects = copied.map(({ project, runs, checkouts }) => ({
    project,
    runs: runs.flatMap((row) => parseUsageRun(row) ?? []),
    checkouts: listedOrder(checkouts, listed),
  }));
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
  let read: ReturnType<typeof opened.database.usageRows>;
  let closing: Problem[];
  try {
    read = opened.database.usageRows();
  } finally {
    closing = opened.database.close();
  }
  if ("problems" in read) return refused([...read.problems, ...closing]);
  if (closing.length > 0) return refused(closing);
  const list = readList(folder);
  return "problems" in list ? refused(list.problems) : report(read.projects, list.paths);
}
