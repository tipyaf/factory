import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import type { CostCaps } from "../story/config.ts";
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

function reachedMessage(subject: string, key: string, cap: number, amount: number): string {
  return `${subject} has reached its cost cap: cost_caps.${key} is ${cap.toFixed(2)} and ${amount.toFixed(2)} was spent; raise the cap in .factory/project.yaml to go on`;
}

/** What was spent on a story and on its request, against the caps (ADR-0066). Pure. */
export function checkCostCaps(runs: readonly RunRecord[], target: string, caps: CostCaps): CostCapCheck {
  const requestId = target.split("/")[0] ?? target;
  const story = spent(runs.filter((run) => run.target === target));
  const request = spent(runs.filter((run) => run.target === requestId || run.target.startsWith(`${requestId}/`)));
  if (target !== requestId && caps.story !== null && story >= caps.story) {
    return { story, request, reached: "story", problem: problem("COST_CAP_REACHED", reachedMessage(target, "story", caps.story, story), 1) };
  }
  if (caps.request !== null && request >= caps.request) {
    return { story, request, reached: "request", problem: problem("COST_CAP_REACHED", reachedMessage(requestId, "request", caps.request, request), 1) };
  }
  return { story, request, reached: null, problem: null };
}
