import type { AgentInput, AgentResult, Engine } from "./engine.ts";
import { runAgentOnce } from "./claude-code-run.ts";

export { buildInvocation, type Invocation, type InvocationInput } from "./invocation.ts";

/** Runs one agent through headless Claude Code, saves its raw output and records the run. */
export async function runAgent(input: AgentInput): Promise<AgentResult> {
  return runAgentOnce(input);
}

export const claudeCodeEngine: Engine = { run: runAgent };
