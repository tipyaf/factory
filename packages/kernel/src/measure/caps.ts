import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import type { CostCaps } from "../story/config.ts";
import type { StepRecord } from "../story/steps.ts";
import type { RunRecord } from "./record.ts";

export interface CostCapCheck {
  readonly story: number;
  readonly request: number;
  readonly reached: "story" | "request" | null;
  readonly problem: Problem | null;
}

function round(amount: number): number {
  return Math.round(amount * 1_000_000) / 1_000_000;
}

function spent(runs: readonly RunRecord[]): number {
  return round(runs.reduce((sum, run) => sum + (run.cost_computed ?? run.cost_reported ?? 0), 0));
}

function reachedMessage(subject: string, key: string, cap: number, amount: number, what = ""): string {
  return `${subject} has reached its cost cap: cost_caps.${key} is ${cap.toFixed(2)} and ${amount.toFixed(2)} was spent${what}; raise the cap in .factory/project.yaml to go on`;
}

/** The build runs of the current attempt: not `verify`, and not before the latest `started` of the target. */
function attemptRuns(runs: readonly RunRecord[], target: string, steps: readonly StepRecord[]): RunRecord[] {
  const starts = steps.filter((step) => step.target === target && step.step === "started").map((step) => Date.parse(step.at));
  const builds = runs.filter((run) => run.target === target && run.step !== "verify");
  if (starts.length === 0) return builds;
  const since = Math.max(...starts);
  return builds.filter((run) => Date.parse(run.at) >= since);
}

/**
 * What was spent on a story and on its request, against the caps (ADR-0066). Pure. `step` is that of the run about to
 * start: nothing builds a landed story in a loop any more, so its build cost does not stop the verifier of an amendment.
 */
export function checkCostCaps(runs: readonly RunRecord[], target: string, caps: CostCaps, steps?: readonly StepRecord[], step?: string): CostCapCheck {
  const requestId = target.split("/")[0] ?? target;
  const story = spent(attemptRuns(runs, target, steps ?? []));
  const request = spent(runs.filter((run) => run.target === requestId || run.target.startsWith(`${requestId}/`)));
  const amendment = step === "verify" && (steps ?? []).some((record) => record.target === target && record.step === "landed");
  if (target !== requestId && !amendment && caps.story !== null && story >= caps.story) {
    return { story, request, reached: "story", problem: problem("COST_CAP_REACHED", reachedMessage(target, "story", caps.story, story, " on the build runs of its current attempt"), 1) };
  }
  if (caps.request !== null && request >= caps.request) {
    return { story, request, reached: "request", problem: problem("COST_CAP_REACHED", reachedMessage(requestId, "request", caps.request, request), 1) };
  }
  return { story, request, reached: null, problem: null };
}
