import type { Problem } from "@factory/kernel/src/spec/read.ts";
import { openCopy, type CoreDatabase, type Read, type UsageProject } from "../db/database.ts";
import { parseUsageRun, type Outcome, type UnreadReason } from "../rules/boundary.ts";
import { groupTotals, listedOrder, targetOf, type RequestFacts } from "../rules/groups.ts";
import { limitsOf, usageText } from "../rules/usage.ts";
import { readFacts } from "./facts.ts";
import { readList } from "./sources.ts";

export const NO_USAGE = { groups: null, limits: null, facts: null, unread: null };

/** The runs of each project, with what the spec files say of their requests. */
export function readProjectFacts(copied: readonly UsageProject[], listed: readonly string[]) {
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
  return { projects, requests, facts, unread };
}

function report(copied: readonly UsageProject[], listed: readonly string[]): Outcome {
  const { projects, requests, facts, unread } = readProjectFacts(copied, listed);
  const groups = groupTotals(projects, requests);
  const limits = limitsOf({ projects, now: new Date().toISOString() });
  return { values: { groups, limits, facts, unread }, text: usageText(groups, limits), problems: [] };
}

/** One read of the copy, with the checkouts that the list names. */
export function readWithList<T>(
  { folder, home }: { readonly folder: string; readonly home: string },
  query: (database: CoreDatabase) => Read<T>,
): { readonly read: T; readonly listed: readonly string[] } | { readonly problems: readonly Problem[] } {
  const opened = openCopy({ folder, home });
  if (!opened.ok) return { problems: opened.problems };
  let read: Read<T>;
  let closing: Problem[];
  try {
    read = query(opened.database);
  } finally {
    closing = opened.database.close();
  }
  if ("problems" in read) return { problems: [...read.problems, ...closing] };
  if (closing.length > 0) return { problems: closing };
  const list = readList(folder);
  return "problems" in list ? { problems: list.problems } : { read, listed: list.paths };
}

export function runUsage(folders: { readonly folder: string; readonly home: string }): Outcome {
  const copy = readWithList(folders, (database) => database.usageRows());
  return "problems" in copy ? { values: NO_USAGE, text: "", problems: copy.problems } : report(copy.read.projects, copy.listed);
}
