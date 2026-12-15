import type { Problem } from "../spec/read.ts";
import { readSteps } from "../state/steps.ts";
import { git } from "../git/git.ts";
import { acceptNext } from "../story/accept.ts";
import { acceptanceFixPlan } from "../story/acceptance-fix.ts";
import { acceptanceFix, type FixRound } from "./acceptance-fix.ts";
import { checkRequest, type RequestCheckOutcome } from "./request-check.ts";
import { sameHeads } from "./state-commit.ts";

export type AcceptOutcome =
  | { readonly ok: false; readonly problems: readonly Problem[] }
  | {
      readonly ok: true;
      readonly accepted: boolean;
      /** The number of request checks run. */
      readonly checks: number;
      readonly rounds: readonly FixRound[];
      /** The names of the checks that failed at the last request check. */
      readonly failed: readonly string[];
      readonly problems: readonly Problem[];
    };

function failedChecks(outcome: Extract<RequestCheckOutcome, { ok: true }>): string[] {
  const names = outcome.run.checks.filter((check) => !check.ok).map((check) => check.name);
  return outcome.run.acceptance === "pass" || names.length > 0 ? names : ["acceptance gate"];
}

/** Runs the request check, gives the failing stories their one fix round and checks once more (REQ-027/S-6). */
export async function acceptRequest(root: string, request: string, clock: () => string): Promise<AcceptOutcome> {
  const first = await checkRequest(root, request, clock);
  if (!first.ok) return first;
  const passedOf = (outcome: typeof first): boolean => outcome.run.checks.every((check) => check.ok) && outcome.run.acceptance === "pass";
  const head = (await git(["rev-parse", "--verify", "--quiet", `refs/heads/fx/${request}/integration`], root)).stdout.trim();
  const heads = await sameHeads(root, head);
  const plan = acceptanceFixPlan({ request, head, steps: await readSteps(root), same: (recorded) => heads.has(recorded) });
  const next = acceptNext({ checks: 1, passed: passedOf(first), fixable: plan.problems.length === 0 });
  if (next === "accepted") return { ok: true, accepted: true, checks: 1, rounds: [], failed: [], problems: [] };
  if (next === "stopped") return { ok: true, accepted: false, checks: 1, rounds: [], failed: failedChecks(first), problems: plan.problems };
  const fixed = await acceptanceFix(root, request, clock);
  if (fixed.problems.length > 0) return { ok: true, accepted: false, checks: 1, rounds: fixed.rounds, failed: failedChecks(first), problems: fixed.problems };
  const second = await checkRequest(root, request, clock);
  if (!second.ok) return { ok: true, accepted: false, checks: 1, rounds: fixed.rounds, failed: failedChecks(first), problems: second.problems };
  const done = acceptNext({ checks: 2, passed: passedOf(second), fixable: false }) === "accepted";
  return { ok: true, accepted: done, checks: 2, rounds: fixed.rounds, failed: done ? [] : failedChecks(second), problems: [] };
}
