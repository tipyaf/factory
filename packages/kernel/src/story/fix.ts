import { testSegments, type TestSegment } from "../check/coverage.ts";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import { REFUSED_EXIT } from "./green.ts";
import { titleNamesCriterion, type TestFileResult } from "./red.ts";
import { attemptSteps, currentReview, type ClassifiedFinding, type Finding, type Replay } from "./review.ts";
import type { StepRecord } from "./steps.ts";

/** The `fix` findings of the target's latest review, or none once a `review_fixed` record follows it. Pure. */
export function fixFindings(records: readonly StepRecord[], target: string): readonly ClassifiedFinding[] {
  const mine = attemptSteps(records, target);
  const review = currentReview(records, target);
  if (review === undefined || mine.some((record, index) => record.step === "review_fixed" && index > mine.lastIndexOf(review))) return [];
  return (review.findings ?? []).filter((item) => item.class === "fix");
}

/** The texts of the segments of `title` in `source`. */
function textsOf(source: string, title: string): string[] {
  return testSegments(source)
    .filter((segment) => segment.title === title)
    .map((segment) => segment.text);
}

/** True when each current text pairs with a different head text of the same value. */
function unchanged(current: readonly string[], before: readonly string[]): boolean {
  const left = [...before];
  for (const text of current) {
    const index = left.indexOf(text);
    if (index === -1) return false;
    left.splice(index, 1);
  }
  return true;
}

/**
 * The tests a fix round counts: in each result file with a text at the story branch's last commit (`head`, by path),
 * a test is dropped only when `head` holds its title and each copy of it in the file's current text (`sources`, by path)
 * pairs with a copy in `head` of the same text. A changed, new or generated test is kept. A file with no `head` text
 * and load errors are kept. Pure.
 */
export function roundResults(
  results: readonly TestFileResult[],
  head: Readonly<Record<string, string>>,
  sources: Readonly<Record<string, string>>,
): TestFileResult[] {
  return results.map((result) => {
    const before = head[result.file];
    if (before === undefined) return result;
    const current = sources[result.file] ?? "";
    return {
      ...result,
      tests: result.tests.filter((test) => {
        const old = textsOf(before, test.title);
        const now = textsOf(current, test.title);
        return !(old.length > 0 && now.length > 0 && unchanged(now, old));
      }),
    };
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

/** One `PROOF_REFUSED` per replay that was refused: it neither reproduces nor closes its finding. Pure. */
export function refusedProofs(findings: readonly Pick<Finding, "title" | "proof">[], replays: readonly Replay[]): Problem[] {
  return findings.flatMap((item, index) => {
    const replay = replays[index];
    if (replay?.exitCode !== REFUSED_EXIT) return [];
    const output = replay.output === undefined || replay.output === "" ? "" : `\n${replay.output}`;
    return [problem("PROOF_REFUSED", `the proof of "${item.title}" was refused (exit ${String(REFUSED_EXIT)}): ${item.proof.command}${output}`, 1)];
  });
}

const FULL_BUDGET_CODES = new Set(["RED_OVER_BUDGET", "RED_AC_UNCOVERED", "PROOF_STILL_FAILS", "ROUND_TEST_CHANGED"]);

/** True when `message` holds `id` as a whole token: not followed by a digit. */
function namesCriterion(message: string, id: string): boolean {
  for (let at = message.indexOf(id); at !== -1; at = message.indexOf(id, at + 1)) {
    if (!/\d/.test(message.charAt(at + id.length))) return true;
  }
  return false;
}

/**
 * One `FIX_BUDGET_FULL` per criterion (sorted) at or over the budget in `titleCounts` that a refusal of the round names:
 * the round cannot add a title there, so the defect says how to go on. Pure.
 */
export function fullBudgetProblems(input: {
  readonly problems: readonly Problem[];
  readonly criteria: readonly string[];
  readonly titleCounts: Readonly<Record<string, number>>;
  readonly hostTitleCounts?: Readonly<Record<string, number>>;
  readonly budget: number;
  readonly target: string;
}): Problem[] {
  const { problems, titleCounts, budget, target } = input;
  const named = problems.filter((item) => FULL_BUDGET_CODES.has(item.code));
  return [...input.criteria]
    .sort()
    .filter((id) => (titleCounts[id] ?? 0) >= budget && named.some((item) => namesCriterion(item.message, id)))
    .map((id) => {
      const host = input.hostTitleCounts?.[id] ?? 0;
      const person =
        host > 0
          ? ` ; the criterion has ${String(host)} title(s) in host tests, which no agent can write: a person commits the change to the host test (and a code fix with the subject "feat(${target}): review fix"), then runs fx story retry ${target} --reason "<text>" --cause test --new-review`
          : "";
      return problem(
        "FIX_BUDGET_FULL",
        `${id} holds ${String(titleCounts[id] ?? 0)} of ${String(budget)} test titles at the story branch tip and the finding needs a test of it: add the finding's assertion to one of its existing tests so it fails now, repair its failing test that the finding's proof names, or run fx spec amend ${target} to raise test_budget.max_tests_per_ac${person}`,
        1,
      );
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
 * follows the current review and the review commit is on the story branch (the round's tests are in: skip the test
 * author); `reset` when the review commit is the branch's last commit but was never recorded (the round stopped
 * while its proofs were replayed: take the commit back); `fresh` otherwise. Pure.
 */
export function planFixRound(records: readonly StepRecord[], target: string, subjects: readonly string[]): FixRoundStart {
  const mine = attemptSteps(records, target);
  const review = currentReview(records, target);
  if (review === undefined) return "fresh";
  const subject = `test(${target}): review`;
  if (mine.slice(mine.lastIndexOf(review) + 1).some((record) => record.step === "review_red")) return subjects.includes(subject) ? "resume" : "fresh";
  if (subjects.at(-1) !== subject) return "fresh";
  if (!mine.some((record) => record.step === "review_superseded")) return "reset";
  const recorded = mine.filter((record) => record.step === "review_red").length;
  return subjects.filter((item) => item === subject).length > recorded ? "reset" : "fresh";
}

export interface RoundTestEdits {
  readonly problems: readonly Problem[];
  /** The changed existing tests the round accepted, in file then source order. */
  readonly changed: readonly { readonly file: string; readonly title: string }[];
  /** Sorted paths whose text changed in a way the rules do not judge. */
  readonly support: readonly string[];
}

/** The segments of `source` that are not paired by identical text with one of `before`, in source order. */
function leftOver(segments: readonly TestSegment[], before: readonly TestSegment[]): TestSegment[] {
  const left = before.map((segment) => segment.text);
  return segments.filter((segment) => {
    const index = left.indexOf(segment.text);
    if (index === -1) return true;
    left.splice(index, 1);
    return false;
  });
}

/** The text of a test file outside its test calls: each segment cut out with its trailing `;` or `,`, then no whitespace. */
function outsideCalls(source: string): string {
  let rest = "";
  let cursor = 0;
  for (const segment of testSegments(source)) {
    const start = source.indexOf(segment.text, cursor);
    if (start === -1) continue;
    let end = start + segment.text.length;
    const after = /^\s*[;,]/.exec(source.slice(end));
    if (after !== null) end += after[0].length;
    rest += source.slice(cursor, start);
    cursor = end;
  }
  return (rest + source.slice(cursor)).replace(/\s+/g, "");
}

/** A test of a story file, by file and title. */
export interface TestRef {
  readonly file: string;
  readonly title: string;
}

/** The criterion and proof command of a fix finding. */
export interface FindingProof {
  readonly criterion: string;
  readonly command: string;
}

function mayChange(path: string, title: string, results: readonly TestFileResult[], criteria: readonly string[], baselineFailing: readonly TestRef[], proofs: readonly FindingProof[]): boolean {
  if (!criteria.some((criterion) => titleNamesCriterion(title, criterion))) return false;
  const own = results.find((result) => result.file === path)?.tests.filter((test) => test.title === title) ?? [];
  if (own.length > 0 && own.every((test) => test.status === "failed")) return true;
  // The baseline keys on file and title: with several same-titled tests the one that failed cannot be told from the others.
  const failedBefore = own.length <= 1 && baselineFailing.some((test) => test.file === path && test.title === title);
  return failedBefore && proofs.some((proof) => titleNamesCriterion(title, proof.criterion) && proof.command.includes(path));
}

/**
 * What a fix round did to the existing tests (REQ-029/S-2): `head` is the text at the baseline tip of each file under
 * `test/` the round changed, added or deleted; `sources` the current text of those that still exist. A removed file or
 * test, and a changed test that does not fail for a finding's criterion, are problems; a change outside the test calls
 * is listed in `support`, not refused. Pure.
 */
export function roundTestEdits(input: {
  readonly head: Readonly<Record<string, string>>;
  readonly sources: Readonly<Record<string, string>>;
  readonly results: readonly TestFileResult[];
  readonly criteria: readonly string[];
  /** The tests that failed at the branch tip before the round. */
  readonly baselineFailing?: readonly TestRef[];
  /** The criterion and proof command of each fix finding. */
  readonly proofs?: readonly FindingProof[];
}): RoundTestEdits {
  const { head, sources, results, criteria } = input;
  const baselineFailing = input.baselineFailing ?? [];
  const proofs = input.proofs ?? [];
  const problems: Problem[] = [];
  const changed: { file: string; title: string }[] = [];
  const support = new Set<string>();
  for (const path of Object.keys(head).sort()) {
    const before = head[path] ?? "";
    const current = sources[path];
    if (current === undefined) {
      problems.push({ ...problem("ROUND_TEST_REMOVED", `${path} was removed or moved: an existing test file stays; restore the file and add new tests in a new file`, 1), path });
      continue;
    }
    if (!path.endsWith(".test.ts")) {
      if (current !== before) support.add(path);
      continue;
    }
    const old = testSegments(before);
    const now = testSegments(current);
    const oldLeft = leftOver(old, now);
    const nowLeft = leftOver(now, old);
    const edited = new Map<string, number>();
    const removed: string[] = [];
    for (const segment of oldLeft) {
      const free = nowLeft.filter((item) => item.title === segment.title).length;
      const used = edited.get(segment.title) ?? 0;
      if (used < free) edited.set(segment.title, used + 1);
      else removed.push(segment.title);
    }
    for (const title of removed) problems.push({ ...problem("ROUND_TEST_REMOVED", `${path}: the test "${title}" was removed; restore it as it was and add a new test instead`, 1), path });
    const taken = new Map<string, number>();
    for (const segment of nowLeft) {
      const used = taken.get(segment.title) ?? 0;
      if (used >= (edited.get(segment.title) ?? 0)) continue;
      taken.set(segment.title, used + 1);
      if (mayChange(path, segment.title, results, criteria, baselineFailing, proofs)) changed.push({ file: path, title: segment.title });
      else problems.push({ ...problem("ROUND_TEST_CHANGED", `${path}: the existing test "${segment.title}" was changed; restore it as it was and add a new test instead`, 1), path });
    }
    if (outsideCalls(before) !== outsideCalls(current)) support.add(path);
  }
  for (const path of Object.keys(sources)) {
    if (head[path] === undefined && !path.endsWith(".test.ts")) support.add(path);
  }
  return { problems, changed, support: [...support].sort() };
}
