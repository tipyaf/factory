import { setTimeout as sleep } from "node:timers/promises";
import { runAgent } from "../engine/claude-code.ts";
import type { AgentInput, AgentResult } from "../engine/engine.ts";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import { appendStep } from "../state/steps.ts";
import { pauseUntil } from "../story/run.ts";
import { infraRetry, isInfraFailure } from "../story/retry-policy.ts";
import type { Clock } from "./start.ts";
import type { StoryContext } from "./story-context.ts";
import { recorded } from "./util.ts";

/** Runs the engine, and again with the same input while `infraRetry` says so; every try is a run record (ADR-0042). */
export async function runAgentWithRetry(input: AgentInput, delays: readonly number[]): Promise<AgentResult> {
  for (let tries = 1; ; tries += 1) {
    const run = await runAgent(input);
    if (!run.ok) return run;
    const next = infraRetry({ exitCode: run.exitCode, status: run.status, stoppedFor: run.stoppedFor, tries, delays });
    if (run.output.usageLimit !== null || !next.retry) return run;
    await sleep(next.delayMs);
  }
}

/** The problem of a run the usage limit refused, else none; a `paused` record is appended for it (REQ-015/S-1). */
export async function usagePause(context: { readonly root: string; readonly target: string; readonly config: { readonly level: string } }, clock: Clock, run: AgentResult): Promise<Problem[]> {
  if (!run.ok || run.output.usageLimit === null) return [];
  const at = clock();
  const until = pauseUntil(run.output.usageLimit.resetsAt, at);
  await appendStep(context.root, { at, level: context.config.level, target: context.target, step: "paused", until });
  return [problem("USAGE_LIMIT", `the usage limit refused the run; the story is paused until ${until}`, 1)];
}

/** The problem of a run that did not end on a successful result, else none. What such a run wrote is no answer: it may have been cut before it was done. */
export function unfinishedRun(run: AgentResult): Problem[] {
  if (!run.ok || run.status === "success") return [];
  return [problem("ENGINE_FAILED", `the engine failed: exit code ${String(run.exitCode)}, status ${run.status}`, 1)];
}

/** Why a verifier run gave nothing to read, with the call that failed in it: a run can end on a success after a refused write. */
export function noVerdict(run: AgentResult): string {
  const call = run.ok ? run.output.failedCall : undefined;
  return `the verifier wrote no verdict${call === undefined ? "" : `; its last failed call: ${call.tool}${call.reason === undefined ? "" : ` (${call.reason})`}`}`;
}

/** The problems of a run that ended on an infrastructure failure, else none; a defect is appended for them. */
export async function infraDefect(context: StoryContext, clock: Clock, run: AgentResult): Promise<Problem[]> {
  if (!run.ok || run.output.usageLimit !== null || !isInfraFailure(run)) return [];
  const problems = unfinishedRun(run);
  await appendStep(context.root, { at: clock(), level: context.config.level, target: context.target, step: "defect", kind: "infrastructure", problems: problems.map((item) => recorded(item)) });
  return problems;
}
