import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import { hasStep, type StepRecord } from "./steps.ts";

export interface RequestCheckOutcome {
  readonly name: string;
  readonly ok: boolean;
}

export interface RequestCheckInput {
  readonly at: string;
  readonly level: string;
  readonly request: string;
  readonly head: string;
  readonly checks: readonly RequestCheckOutcome[];
}

/** The `request_checked` step record: `pass` when every check passed (REQ-022/S-2). Pure. */
export function requestCheckRecord(input: RequestCheckInput): StepRecord {
  return {
    at: input.at,
    level: input.level,
    target: input.request,
    step: "request_checked",
    head: input.head,
    result: input.checks.every((check) => check.ok) ? "pass" : "fail",
    checks: input.checks.map((check) => ({ name: check.name, ok: check.ok })),
  };
}

/** `REQUEST_NOT_LANDED` when some stories have no `landed` record; empty otherwise. Pure. */
export function notLandedProblems(request: string, stories: readonly string[], steps: readonly StepRecord[]): Problem[] {
  const missing = stories.map((id) => `${request}/${id}`).filter((target) => !hasStep(steps, target, "landed"));
  return missing.length === 0 ? [] : [problem("REQUEST_NOT_LANDED", `${request} has stories that have not landed: ${missing.join(", ")}`, 1)];
}

/** The last `limit` lines of a check output. Pure. */
export function lastLines(output: string, limit = 40): string {
  return output.trimEnd().split("\n").slice(-limit).join("\n");
}

export interface RequestCheckReport extends RequestCheckOutcome {
  readonly output: string;
}

/** The printed report: a line per check, the tail of each failure, the verdict. Pure. */
export function requestCheckLines(request: string, checks: readonly RequestCheckReport[]): string[] {
  const lines = checks.map((check) => `${check.name}: ${check.ok ? "pass" : "fail"}`);
  for (const check of checks.filter((item) => !item.ok)) lines.push(`--- ${check.name}`, lastLines(check.output));
  lines.push(`request check ${request}: ${checks.every((check) => check.ok) ? "passed" : "failed"}`);
  return lines;
}
