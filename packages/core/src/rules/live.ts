import type { LiveRun, LiveState } from "@factory/kernel/src/story/live-run.ts";
import type { Problem } from "@factory/kernel/src/spec/read.ts";

export interface LiveProject {
  readonly company: string;
  readonly id: number;
}

export interface LiveRow {
  readonly companyId: string;
  readonly projectId: number;
  readonly name: string;
  /** The path of `checkouts.yaml`. */
  readonly checkout: string;
  readonly target: string;
  readonly step: string;
  readonly agent: string;
  readonly runner: string;
  readonly startedAt: string;
  readonly timeLimitMs: number;
  readonly pid: number;
  readonly processStart: string | null;
}

export type StoredLiveRow = LiveRow & { readonly id: number; readonly seenAt: string };

export interface LiveCheckout {
  readonly path: string;
  /** Null when the copy does not know the checkout. */
  readonly project: LiveProject | null;
  readonly runs: readonly { readonly run: LiveRun; readonly state: LiveState }[];
  /** The folder exists and every live file of it was read. */
  readonly readable: boolean;
}

function rowOf(run: LiveRun, checkout: string, { company, id }: LiveProject): LiveRow {
  return {
    companyId: company,
    projectId: id,
    name: run.name,
    checkout,
    target: run.target,
    step: run.step,
    agent: run.agent,
    runner: run.runner,
    startedAt: run.started_at,
    timeLimitMs: run.time_limit_ms,
    pid: run.pid,
    processStart: run.process_start,
  };
}

/** The runs to write and the ids of the rows to remove: a row that may be alive goes only when its file is known to be gone. */
export function liveChange({
  rows,
  checkouts,
  rowState,
}: {
  readonly rows: readonly StoredLiveRow[];
  readonly checkouts: readonly LiveCheckout[];
  readonly rowState: (row: StoredLiveRow) => LiveState;
}): { readonly put: LiveRow[]; readonly remove: number[] } {
  const put = checkouts.flatMap(({ path, project, runs }) =>
    project === null ? [] : runs.filter(({ state }) => state !== "dead").map(({ run }) => rowOf(run, path, project)),
  );
  const byPath = new Map(checkouts.map((checkout) => [checkout.path, checkout]));
  const fileGone = ({ checkout, name }: StoredLiveRow): boolean => {
    const found = byPath.get(checkout);
    return found?.readable === true && !found.runs.some(({ run }) => run.name === name);
  };
  const remove = rows.filter((row) => rowState(row) === "dead" || fileGone(row)).map(({ id }) => id);
  return { put, remove };
}

/** The problems of one declared checkout; each carries its path. */
export function checkoutLiveProblems({
  path,
  exists,
  imported,
  read,
}: {
  readonly path: string;
  readonly exists: boolean;
  readonly imported: boolean;
  /** The problems of reading its live files. */
  readonly read: readonly Problem[];
}): Problem[] {
  const problem = (code: string, message: string): Problem => ({ code, message, line: 1, path });
  return [
    ...(imported ? [] : [problem("LIVE_NOT_IMPORTED", `${path} is not in the copy yet: run core import`)]),
    ...(exists ? [] : [problem("LIVE_CHECKOUT_ABSENT", `there is no folder at ${path}`)]),
    ...read.map((found) => ({ ...found, path })),
  ];
}
