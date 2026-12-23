import { statSync } from "node:fs";
import { processFacts, readLiveRuns } from "@factory/kernel/src/engine/live-files.ts";
import { liveState } from "@factory/kernel/src/story/live-run.ts";
import type { Problem } from "@factory/kernel/src/spec/read.ts";
import { openCopy, type CoreDatabase } from "../db/database.ts";
import type { Outcome } from "../rules/boundary.ts";
import { checkoutLiveProblems, liveChange, type LiveCheckout, type LiveProject } from "../rules/live.ts";
import { readList } from "./sources.ts";

export const NO_LIVE = { live: null, removed: null };

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

async function readOne(path: string, project: LiveProject | null): Promise<{ checkout: LiveCheckout; problems: Problem[] }> {
  const exists = isDirectory(path);
  const { runs, problems } = exists ? await readLiveRuns(path) : { runs: [], problems: [] };
  return {
    checkout: { path, project, runs, readable: exists && problems.length === 0 },
    problems: checkoutLiveProblems({ path, exists, imported: project !== null, read: problems }),
  };
}

function refused(problems: readonly Problem[]): Outcome {
  return { values: NO_LIVE, text: "", problems };
}

async function copyLive(database: CoreDatabase, folder: string): Promise<Outcome> {
  const list = readList(folder);
  if ("problems" in list) return refused(list.problems);
  const stored = database.liveRows();
  if ("problems" in stored) return refused(stored.problems);
  const projects = new Map(stored.checkouts.map(({ path, company, id }) => [path, { company, id }]));
  const read = [];
  for (const path of list.paths) read.push(await readOne(path, projects.get(path) ?? null));
  const facts = await processFacts();
  const change = liveChange({
    rows: stored.rows,
    checkouts: read.map(({ checkout }) => checkout),
    rowState: (row) => liveState({ process_start: row.processStart }, facts(row.pid)),
  });
  const applied = database.applyLive({ ...change, at: new Date().toISOString() });
  const problems = read.flatMap((one) => one.problems);
  if ("problems" in applied) return refused([...problems, ...applied.problems]);
  const { live, removed } = applied;
  return { values: { live, removed }, text: `live ${String(live)}, removed ${String(removed)}`, problems };
}

export async function runLive({ folder, home }: { readonly folder: string; readonly home: string }): Promise<Outcome> {
  const opened = openCopy({ folder, home });
  if (!opened.ok) return refused(opened.problems);
  let outcome: Outcome;
  let closing: Problem[];
  try {
    outcome = await copyLive(opened.database, folder);
  } finally {
    closing = opened.database.close();
  }
  return { ...outcome, problems: [...outcome.problems, ...closing] };
}
