import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import type { StepRecord } from "./steps.ts";

export interface AcceptanceFixInput {
  readonly request: string;
  /** The tip of `fx/<REQ-nnn>/integration`. */
  readonly head: string;
  readonly steps: readonly StepRecord[];
  /** Whether a recorded head has the content of `head`; by default only `head` itself does. */
  readonly same?: (recorded: string) => boolean;
}

export interface AcceptanceFixPlan {
  /** The stories to give a round, in story number order. */
  readonly rounds: readonly string[];
  /** The attributed stories that have had their round already. */
  readonly used: readonly string[];
  readonly problems: readonly Problem[];
}

function storyNumber(target: string): number {
  return Number(/(\d+)$/.exec(target)?.[1] ?? 0);
}

/** The stories a failed request check names that have no round yet, and why there is none otherwise (REQ-027/S-5). Pure. */
export function acceptanceFixPlan(input: AcceptanceFixInput): AcceptanceFixPlan {
  const { request, head, steps, same = (recorded: string) => recorded === head } = input;
  const latest = steps.findLast((record) => record.target === request && record.step === "request_checked");
  if (latest === undefined || latest.result !== "fail" || latest.head === undefined || !same(latest.head)) {
    const message = `${request} has no failed request check at the tip ${head.slice(0, 7)} of its integration branch; run fx request check ${request}`;
    return { rounds: [], used: [], problems: [problem("REQUEST_NOT_FAILED", message, 1)] };
  }
  const attributed = Object.keys(latest.attributed ?? {}).sort((a, b) => storyNumber(a) - storyNumber(b));
  if (attributed.length === 0) {
    const failed = (latest.checks ?? []).filter((check) => !check.ok).map((check) => check.name).join(", ");
    const message = `the failed check of ${request} names no story to fix (${String(latest.unattributed?.length ?? 0)} unattributed failing tests, failed checks: ${failed}); the human decides`;
    return { rounds: [], used: [], problems: [problem("FIX_NOT_ATTRIBUTED", message, 1)] };
  }
  const had = new Set(steps.filter((record) => record.step === "acceptance_fix").map((record) => record.target));
  const used = attributed.filter((target) => had.has(target));
  const rounds = attributed.filter((target) => !had.has(target));
  if (rounds.length === 0) {
    return { rounds, used, problems: [problem("FIX_ROUND_USED", `every story the failed check of ${request} names has had its round: ${used.join(", ")}`, 1)] };
  }
  return { rounds, used, problems: [] };
}

/** The problem of a round whose story tests all pass at the tip. */
export function fixNothingProblem(target: string): Problem {
  return problem("FIX_NOTHING", `${target} has no failing test at the tip`, 1);
}

/** The problem of a round whose landing found the integration branch somewhere else than at its tip. */
export function tipMovedProblem(branch: string, from: string, to: string): Problem {
  return problem("TIP_MOVED", `${branch} moved from ${from.slice(0, 7)} to ${to.slice(0, 7)} during the round`, 1);
}

/** The line `fx request fix` prints for a round. */
export function roundLine(target: string, result: "pass" | "fail", problems: readonly { readonly code: string }[]): string {
  if (result === "pass") return `${target}: fixed`;
  const codes = [...new Set(problems.map((item) => item.code))];
  return codes.length === 0 ? `${target}: not fixed` : `${target}: not fixed (${codes.join(", ")})`;
}
