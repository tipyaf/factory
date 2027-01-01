import { join } from "node:path";
import { splitTime, TIMES_FILE, type Span, type StepTime, type TimedStep } from "../measure/times.ts";
import { appendRecord } from "../state/records.ts";

interface Watch {
  readonly ticks: number[];
  readonly agents: Span[];
  readonly checks: Span[];
}

/** The watch of the open timed step; a process runs one step at a time. */
let open: Watch | undefined;

function tick(watch: Watch): number {
  const now = Date.now();
  watch.ticks.push(now);
  return now;
}

/** Runs `work` and counts its time in the open timed step; outside one it only runs it. */
export async function counted<T>(kind: "agents" | "checks", work: () => Promise<T>): Promise<T> {
  const watch = open;
  if (watch === undefined) return work();
  const from = tick(watch);
  try {
    return await work();
  } finally {
    watch[kind].push({ from, to: tick(watch) });
  }
}

export interface TimedRun {
  readonly root: string;
  readonly level: string;
  readonly target: string;
  readonly step: TimedStep;
  readonly clock: () => string;
}

/**
 * Runs a step and appends its line to `times.jsonl`. `judge` says whether it ended well, or undefined for no line; its
 * result is undefined when the step threw. A line that cannot be written is only a warning.
 */
export async function timedStep<T>(run: TimedRun, work: () => Promise<T>, judge: (result: T | undefined, ranChecks: boolean) => boolean | undefined): Promise<T> {
  const watch: Watch = { ticks: [], agents: [], checks: [] };
  const start = tick(watch);
  const timer = setInterval(() => tick(watch), 1_000);
  open = watch;
  let result: T | undefined;
  try {
    result = await work();
    return result;
  } finally {
    clearInterval(timer);
    open = undefined;
    const wall = tick(watch) - start;
    const ok = judge(result, watch.checks.length > 0);
    if (ok !== undefined) {
      const line: StepTime = { at: run.clock(), level: run.level, target: run.target, step: run.step, ok, wall_ms: wall, ...splitTime(watch.ticks, watch.agents, watch.checks) };
      await appendRecord(join(run.root, TIMES_FILE), line).catch((error: unknown) => {
        process.stderr.write(`warning: the time of step ${run.step} was not written to ${TIMES_FILE}: ${error instanceof Error ? error.message : String(error)}\n`);
      });
    }
  }
}
