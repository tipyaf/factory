import { parseRunOutput, type RunOutput, type RunReason } from "../measure/claude-code-output.ts";
import { withPartialUsage } from "../measure/context-live.ts";
import type { Problem } from "../spec/read.ts";
import type { RunnerSettings } from "./runner-settings.ts";

export const RUN_LIMIT_CODES = ["RUN_TIME_LIMIT", "RUN_OUTPUT_LIMIT", "RUN_WORKTREE_LIMIT", "RUN_MEMORY_LIMIT"] as const;

export type RunLimitCode = (typeof RUN_LIMIT_CODES)[number];

const MAX_GAP_MS = 5000;

/** The time awake after a tick: a long gap is a sleep of the machine and counts five seconds at most. Pure. */
export function awakeTime(elapsedMs: number, gapMs: number): number {
  return elapsedMs + Math.min(MAX_GAP_MS, Math.max(0, gapMs));
}

/** True when a story failed only because of limits of its run. Pure. */
export function limitStop(problems: readonly Problem[]): boolean {
  return problems.length > 0 && problems.every((item) => (RUN_LIMIT_CODES as readonly string[]).includes(item.code));
}

/** Why a run was ended at a limit. Pure. */
export function limitReason(code: RunLimitCode, settings: RunnerSettings): RunReason {
  const reached = code === "RUN_TIME_LIMIT" ? `time limit of ${String(settings.timeMs / 1000)} seconds` : `output limit of ${String(settings.outputBytes)} bytes`;
  return { code, message: `the run was ended at its ${reached}` };
}

function events(lines: readonly string[]): Record<string, unknown>[] {
  return lines.flatMap((line) => {
    try {
      const event = JSON.parse(line) as unknown;
      return typeof event === "object" && event !== null && !Array.isArray(event) ? [event as Record<string, unknown>] : [];
    } catch {
      return [];
    }
  });
}

/** The output of a run ended at a limit, from the lines read before the stop: a `result` event, else the assistant events. Pure. */
export function limitedOutput(lines: readonly string[], reason: RunReason): RunOutput {
  const parsed = parseRunOutput(lines.join("\n"));
  const counted = parsed.status === "incomplete" ? withPartialUsage(parsed, events(lines)) : parsed;
  return { ...counted, status: "incomplete", reason };
}
