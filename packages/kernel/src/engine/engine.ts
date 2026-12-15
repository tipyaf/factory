import type { RunOutput } from "../measure/claude-code-output.ts";
import type { Problem } from "../spec/read.ts";
import type { CacheTtl, Effort } from "../story/config.ts";

/** One agent run (REQ-004/S-2). Paths are relative to `workdir`. */
export interface AgentInput {
  /** The main checkout, where state records go. */
  readonly root: string;
  readonly agent: string;
  /** Appended to the engine's system prompt. */
  readonly playbook: string;
  readonly prompt: string;
  readonly workdir: string;
  readonly writablePaths: readonly string[];
  readonly readOnlyPaths: readonly string[];
  readonly target: string;
  readonly step: string;
  readonly attempt: number;
  readonly model?: string;
  readonly effort?: Effort;
  readonly cacheTtl?: CacheTtl;
  /** End every process of the agent's group when it exits, and wait until none is left (REQ-028/S-7). */
  readonly reapProcesses?: boolean;
}

export type AgentResult =
  | {
      readonly ok: true;
      readonly runId: string;
      readonly exitCode: number;
      readonly status: RunOutput["status"];
      readonly output: RunOutput;
    }
  | { readonly ok: false; readonly problems: readonly Problem[] };

/** What runs an agent; Claude Code today, the Runner later (ADR-0057). */
export interface Engine {
  run(input: AgentInput): Promise<AgentResult>;
}
