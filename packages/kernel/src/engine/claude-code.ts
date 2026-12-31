import { problem } from "../spec/common.ts";
import { counted } from "../loop/stopwatch.ts";
import { restartPrompt } from "../story/context-handoff.ts";
import type { AgentInput, AgentResult } from "./engine.ts";
import { runAgentOnce } from "./claude-code-run.ts";
import { appendAlert, appendRestart, contextConfigOf, readHandoff } from "./context-restart.ts";

export { buildInvocation, type Invocation, type InvocationInput } from "./invocation.ts";
export { endProcessGroup } from "./claude-code-run.ts";

/** Runs one agent through headless Claude Code, restarting it with a fresh context when it was stopped for its context (REQ-035/S-5). */
export function runAgent(input: AgentInput): Promise<AgentResult> {
  return counted("agents", () => runRestarted(input));
}

async function runRestarted(input: AgentInput): Promise<AgentResult> {
  const context = await contextConfigOf(input);
  const given = new Set<string>();
  const runIds: string[] = [];
  let current: AgentInput = { ...input, context, restarts: 0 };
  let record: (() => Promise<void>) | undefined;
  for (;;) {
    let started = record === undefined;
    const written = record;
    const run = await runAgentOnce(current, {
      onStart: async () => {
        started = true;
        await written?.();
      },
    });
    if (!run.ok) {
      if (!started) await appendAlert(input, "restart_refused", run.problems.map((item) => item.code).join(", "));
      return run;
    }
    runIds.push(run.runId);
    for (const alert of run.alerts ?? []) {
      if (given.has(alert)) continue;
      given.add(alert);
      const spot = run.alertSpots?.[alert] ?? run.stop;
      const where = spot === undefined ? "" : `, turn ${String(spot.turn)}, size ${String(spot.size)}`;
      await appendAlert(input, alert, `run ${run.runId}${where}`);
    }
    const stop = run.stop;
    if (run.stoppedFor !== "context" || stop === undefined) return run;
    const used = current.restarts ?? 0;
    if (stop.final) {
      const message = `${input.agent} at step ${input.step} reached ${String(stop.size)} tokens of context after ${String(used)} restarts; a person decides`;
      return { ok: false, problems: [problem("CONTEXT_LIMIT_REACHED", message, 1)] };
    }
    const handoff = await readHandoff(input, runIds, stop, used + 1);
    if (!handoff.ok) {
      await appendAlert(input, "restart_refused", handoff.problem.code);
      return { ok: false, problems: [handoff.problem] };
    }
    current = { ...input, context, prompt: restartPrompt(input.prompt, handoff.text), restarts: used + 1 };
    record = () => appendRestart(input, run.runId, stop, used + 1);
  }
}
