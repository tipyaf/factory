import type { RunOutput } from "../measure/claude-code-output.ts";
import type { Problem } from "../spec/read.ts";
import type { CacheTtl, Effort } from "../story/config.ts";
import type { ContextBand, ContextConfig } from "../story/context-config.ts";
import type { ContextAlert } from "../story/context-handoff.ts";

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
  /** The context configuration, used as it is; without it the run is not watched (REQ-035/S-4). */
  readonly context?: ContextConfig;
  /** Restarts already made for this story step, 0 by default. */
  readonly restarts?: number;
  /** A Stop hook that shows the author the problems the red pre-check would refuse (REQ-050/S-1). */
  readonly stopCheck?: { readonly target: string };
  /** End every process of the agent's group when it exits, and wait until none is left (REQ-028/S-7). */
  readonly reapProcesses?: boolean;
}

/**
 * Honest limits of a run ended for its context: the output tokens on the stream are those of each message's start
 * (median 3 % of the true output over the 523 outputs on disk), so a stopped run's output tokens and cost are a
 * strong underestimate; its input, cache-write and cache-read numbers are exact; a signal sent right after a tool
 * result usually lands while the next API request is in flight, whose tokens never appear in the stream. The cost
 * counts against the caps as far as the events show it (ADR-0066).
 */
export interface ContextStop {
  readonly turn: number;
  readonly size: number;
  readonly band: ContextBand;
  readonly final: boolean;
}

export type AgentResult =
  | {
      readonly ok: true;
      readonly runId: string;
      readonly exitCode: number;
      readonly status: RunOutput["status"];
      readonly output: RunOutput;
      readonly stoppedFor?: "context";
      readonly stop?: ContextStop;
      /** The alerts given during the run, when it was watched. */
      readonly alerts?: readonly ContextAlert[];
      /** The turn and the context size at which each alert was given. */
      readonly alertSpots?: Readonly<Partial<Record<ContextAlert, { readonly turn: number; readonly size: number }>>>;
    }
  | { readonly ok: false; readonly problems: readonly Problem[] };

/** What runs an agent; Claude Code today, the Runner later (ADR-0057). */
export interface Engine {
  run(input: AgentInput): Promise<AgentResult>;
}
