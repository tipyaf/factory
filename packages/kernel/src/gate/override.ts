import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import type { Actor, GateRecord, OverrideCause, OverrideRecord } from "../state/records.ts";
import type { Stage } from "./required-items.ts";
import { latestRecord } from "./run.ts";

/** A reason shorter than this, once trimmed, is refused. */
export const MIN_REASON_LENGTH = 10;

export const OVERRIDE_CAUSES: readonly OverrideCause[] = ["code", "test", "spec", "environment", "kernel"];

/** The problem for a cause outside the accepted values, or `undefined` when it is absent or accepted. Pure. */
export function checkCause(cause: string | undefined): Problem | undefined {
  if (cause === undefined || (OVERRIDE_CAUSES as readonly string[]).includes(cause)) return undefined;
  return problem("OVERRIDE_CAUSE", `the cause must be one of ${OVERRIDE_CAUSES.join(", ")}`, 1);
}

/** The `--reason` and `--cause` values of exactly those two options, in either order; `undefined` otherwise. Pure. */
export function parseReasonAndCause(args: readonly string[]): { readonly reason: string; readonly cause: string } | undefined {
  if (args.length !== 4) return undefined;
  const [a, aValue = "", b, bValue = ""] = args;
  if (a === "--reason" && b === "--cause") return { reason: aValue, cause: bValue };
  if (a === "--cause" && b === "--reason") return { reason: bValue, cause: aValue };
  return undefined;
}

/** The actor `FX_ACTOR` declares, or why there is none. An agent run has none. Pure. */
export function declaredActor(env: Readonly<Record<string, string | undefined>>): { readonly actor: Actor } | { readonly problem: Problem } {
  if (env["FX_AGENT_RUN"] !== undefined) {
    return { problem: problem("ACTOR_AGENT_RUN", "this command records a decision and cannot run inside an agent run (FX_AGENT_RUN is set)", 1) };
  }
  const value = env["FX_ACTOR"];
  if (value === undefined || value === "") {
    return { problem: problem("ACTOR_MISSING", "no actor is declared: write FX_ACTOR=user or FX_ACTOR=orchestrator in front of the command, never in a shell profile", 1) };
  }
  if (value === "user" || value === "orchestrator") return { actor: value };
  return { problem: problem("ACTOR_INVALID", "FX_ACTOR must be user or orchestrator", 1) };
}

export interface OverrideInput {
  readonly actor?: Actor;
  readonly cause?: string;
  readonly records: readonly GateRecord[];
  readonly stage: Stage;
  readonly target: string;
  readonly reason: string;
  readonly by: string;
  readonly level: string;
  readonly at: string;
}

export type OverridePlan =
  | { readonly ok: false; readonly problems: readonly Problem[] }
  | { readonly ok: true; readonly override: OverrideRecord; readonly gate: GateRecord };

/** The two records a human override appends, or why it is refused (REQ-003/S-5, ADR-0052). Pure. */
export function planOverride(input: OverrideInput): OverridePlan {
  const latest = latestRecord(input.records, input.stage, input.target);
  const reason = input.reason.trim();
  const problems: Problem[] = [];
  const badCause = checkCause(input.cause);
  if (badCause !== undefined) problems.push(badCause);
  if (latest === undefined) {
    problems.push(problem("OVERRIDE_NOTHING", `no ${input.stage} gate record for ${input.target}`, 1));
  }
  if (reason.length < MIN_REASON_LENGTH) {
    problems.push(problem("OVERRIDE_REASON", `the reason must have at least ${String(MIN_REASON_LENGTH)} characters`, 1));
  }
  if (latest === undefined || problems.length > 0) return { ok: false, problems };
  const { at, level, stage, target, by, cause, actor } = input;
  return {
    ok: true,
    override: { at, level, stage, target, by, reason, previous_result: latest.result, ...(cause === undefined ? {} : { cause: cause as OverrideCause }), ...(actor === undefined ? {} : { actor }) },
    gate: { ...latest, at, result: "pass", overridden: true },
  };
}
