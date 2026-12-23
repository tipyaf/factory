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
  // An import may give a checkout another project during a run.
  const moved = (row: StoredLiveRow): boolean =>
    put.some(
      ({ checkout, name, companyId, projectId }) =>
        checkout === row.checkout && name === row.name && (companyId !== row.companyId || projectId !== row.projectId),
    );
  const remove = rows.filter((row) => rowState(row) === "dead" || fileGone(row) || moved(row)).map(({ id }) => id);
  return { put, remove };
}

/** What one declared checkout gives to the pass; each problem carries its path. */
export function checkoutLive({
  path,
  project,
  exists,
  runs,
  problems,
}: {
  readonly path: string;
  readonly project: LiveProject | null;
  readonly exists: boolean;
  readonly runs: LiveCheckout["runs"];
  /** The problems of reading its live files. */
  readonly problems: readonly Problem[];
}): { readonly checkout: LiveCheckout; readonly problems: Problem[] } {
  const problem = (code: string, message: string): Problem => ({ code, message, line: 1, path });
  // The kernel takes any finite number; the integer column only gives a safe integer back.
  const storable = ({ run }: LiveCheckout["runs"][number]): boolean => Number.isSafeInteger(run.time_limit_ms);
  const invalid = [
    ...problems.map((found) => ({ ...found, path })),
    ...runs
      .filter((read) => !storable(read))
      .map(({ run }) => problem("LIVE_RUN_INVALID", `the time limit of the run ${run.name} cannot be stored`)),
  ];
  return {
    checkout: { path, project, runs: runs.filter(storable), readable: exists && invalid.length === 0 },
    problems: [
      ...(project === null ? [problem("LIVE_NOT_IMPORTED", `${path} is not in the copy yet: run core import`)] : []),
      ...(exists ? [] : [problem("LIVE_CHECKOUT_ABSENT", `there is no folder at ${path}`)]),
      ...invalid,
    ],
  };
}
