import { setTimeout as sleep } from "node:timers/promises";
import { runAgent } from "../engine/claude-code.ts";
import type { AgentInput, AgentResult } from "../engine/engine.ts";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import { appendStep } from "../state/steps.ts";
import { infraRetry, isInfraFailure } from "../story/retry-policy.ts";
import type { Clock } from "./start.ts";
import type { StoryContext } from "./story-context.ts";
import { recorded } from "./util.ts";

/** Runs the engine, and again with the same input while `infraRetry` says so; every try is a run record (ADR-0042). */
export async function runAgentWithRetry(input: AgentInput, delays: readonly number[]): Promise<AgentResult> {
  for (let tries = 1; ; tries += 1) {
    const run = await runAgent(input);
    if (!run.ok) return run;
    const next = infraRetry({ exitCode: run.exitCode, status: run.status, tries, delays });
    if (!next.retry) return run;
    await sleep(next.delayMs);
  }
}

/** The problems of a run that ended on an infrastructure failure, else none; a defect is appended for them. */
export async function infraDefect(context: StoryContext, clock: Clock, run: AgentResult): Promise<Problem[]> {
  if (!run.ok || !isInfraFailure(run)) return [];
  const problems = [problem("ENGINE_FAILED", `the engine failed: exit code ${String(run.exitCode)}, status ${run.status}`, 1)];
  await appendStep(context.root, { at: clock(), level: context.config.level, target: context.target, step: "defect", kind: "infrastructure", problems: problems.map((item) => recorded(item)) });
  return problems;
}
