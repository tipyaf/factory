import { testTitles } from "../check/coverage.ts";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import { titleNamesCriterion, type TestFileResult } from "./red.ts";
import type { ClassifiedFinding, Replay } from "./review.ts";
import type { StepRecord } from "./steps.ts";

/** The `fix` findings of the target's latest review, or none once a `review_fixed` record follows it. Pure. */
export function fixFindings(records: readonly StepRecord[], target: string): readonly ClassifiedFinding[] {
  const mine = records.filter((record) => record.target === target);
  const review = mine.findLast((record) => record.step === "review");
  if (review === undefined || mine.some((record, index) => record.step === "review_fixed" && index > mine.lastIndexOf(review))) return [];
  return (review.findings ?? []).filter((item) => item.class === "fix");
}

/**
 * The tests a fix round added: in each result file, only the tests whose title is not in the file's text at the
 * story branch's last commit (`head`, by path; absent for a new file). Load errors are kept. Pure.
 */
export function roundResults(results: readonly TestFileResult[], head: Readonly<Record<string, string>>): TestFileResult[] {
  return results.map((result) => {
    const before = head[result.file];
    if (before === undefined) return result;
    const titles = new Set(testTitles(before));
    return { ...result, tests: result.tests.filter((test) => !titles.has(test.title)) };
  });
}

/**
 * The fix round's red-gate problems that stop the round. A new test that passes is not one: it may close a test gap,
 * which the replayed proofs decide. Pure.
 */
export function blockingRedProblems(problems: readonly Problem[]): Problem[] {
  return problems.filter((item) => item.code !== "RED_NOT_FAILING");
}

function proofFailure(item: ClassifiedFinding, replay: Replay | undefined): string | undefined {
  if (replay !== undefined && !replay.timedOut && replay.exitCode === 0) return undefined;
  return replay === undefined ? "was not replayed" : replay.timedOut ? "timed out" : `exits with ${String(replay.exitCode)}`;
}

/** One `PROOF_STILL_FAILS` per finding whose replayed proof does not succeed (exit 0, in time). Pure. */
export function openProofs(findings: readonly ClassifiedFinding[], replays: readonly Replay[]): Problem[] {
  return findings.flatMap((item, index) => {
    const how = proofFailure(item, replays[index]);
    return how === undefined ? [] : [problem("PROOF_STILL_FAILS", `the proof of "${item.title}" ${how}: ${item.proof.command}`, 1)];
  });
}

export interface FixRoundPlan {
  /** Findings whose proof succeeds with the round's tests: closed by tests alone. */
  readonly closed: readonly ClassifiedFinding[];
  /** Findings left to the developer: their proof still fails and a new failing test names their criterion. */
  readonly developer: readonly ClassifiedFinding[];
  /** Set when the round fails: a finding whose proof still fails has no new failing test. */
  readonly problems: readonly Problem[];
}

/**
 * What a fix round does after its tests are committed and every proof replayed (hotfix after REQ-012/S-4). A finding
 * whose proof now succeeds is closed; the others go to the developer only when each has a new failing test naming its
 * criterion; otherwise the round fails. Pure.
 */
export function fixRoundPlan(input: {
  readonly findings: readonly ClassifiedFinding[];
  readonly replays: readonly Replay[];
  readonly tests: readonly { readonly title: string; readonly status: string }[];
}): FixRoundPlan {
  const closed: ClassifiedFinding[] = [];
  const developer: ClassifiedFinding[] = [];
  const problems: Problem[] = [];
  input.findings.forEach((item, index) => {
    const how = proofFailure(item, input.replays[index]);
    if (how === undefined) {
      closed.push(item);
      return;
    }
    const criterion = item.criterion;
    if (criterion !== undefined && input.tests.some((test) => test.status === "failed" && titleNamesCriterion(test.title, criterion))) {
      developer.push(item);
      return;
    }
    const named = criterion ?? "its criterion";
    problems.push(problem("PROOF_STILL_FAILS", `the proof of "${item.title}" ${how} with the new tests, and no new failing test names ${named}: ${item.proof.command}`, 1));
  });
  return problems.length > 0 ? { closed, developer: [], problems } : { closed, developer, problems };
}

/** How a fix round starts, from the state records and the story branch's commit subjects, oldest first. */
export type FixRoundStart = "fresh" | "resume" | "reset";

/**
 * Resuming a fix round from git and state records (hotfix after REQ-012/S-7): `resume` when a `review_red` record
 * follows the latest review and the review commit is on the story branch (the round's tests are in: skip the test
 * author); `reset` when the review commit is the branch's last commit but was never recorded (the round stopped
 * while its proofs were replayed: take the commit back); `fresh` otherwise. Pure.
 */
export function planFixRound(records: readonly StepRecord[], target: string, subjects: readonly string[]): FixRoundStart {
  const mine = records.filter((record) => record.target === target);
  const review = mine.findLast((record) => record.step === "review");
  if (review === undefined) return "fresh";
  const subject = `test(${target}): review`;
  if (mine.slice(mine.lastIndexOf(review) + 1).some((record) => record.step === "review_red")) return subjects.includes(subject) ? "resume" : "fresh";
  return subjects.at(-1) === subject ? "reset" : "fresh";
}
