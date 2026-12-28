import { join } from "node:path";
import { nodeFs } from "../cli/node-fs.ts";
import { runAgent } from "../engine/claude-code.ts";
import { usagePause } from "./agent.ts";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import { appendStep, readSteps } from "../state/steps.ts";
import { checkProblems, testCheckProblems } from "../story/green.ts";
import { blockingRedProblems, fixFindings, fixRoundPlan, fullBudgetProblems, openProofs, planFixRound, refusedProofs, roundResults, roundTestEdits, type FindingProof, type FixRoundPlan, type RoundTestEdits, type TestRef } from "../story/fix.ts";
import { recordMessage, type RoundFacts } from "../story/adopt.ts";
import { fixRedPrompt } from "../story/prompts.ts";
import { parseSpecText } from "../spec/read.ts";
import { readProjectBudget, readTestBudget, testBudget } from "../story/config.ts";
import { testTitles } from "../check/coverage.ts";
import { checkRed, isUnder, storyTestFiles, titleNamesCriterion } from "../story/red.ts";
import type { ClassifiedFinding } from "../story/review.ts";
import { isHostTest } from "../story/host-tests.ts";
import { git, gitOk } from "../git/git.ts";
import { developerStep, runChecks } from "./green.ts";
import { replayAll } from "./review.ts";
import { checkIntegrity, checkStoryBranch, restoreTests, testsRecord } from "./integrity.ts";
import { appendDefect } from "./diagnose.ts";
import { storyCommits } from "./land.ts";
import { discardLeftovers } from "./discard.ts";
import { readTextInside } from "./inside.ts";
import { DISCARD_REASONS } from "../story/steps.ts";
import { loadPlaybook, redLint, redTypeCheck } from "./red.ts";
import type { Clock, StepOutcome } from "./start.ts";
import type { StoryContext } from "./story-context.ts";
import { namedTestRunners, runStoryTests, runTestChecks, storyTestSources } from "./story-tests.ts";
import { changedFiles, discardChanges, filesUnder } from "./worktree.ts";
import { exists, recorded } from "./util.ts";
import { promptTemplates } from "./prompt-templates.ts";

const ATTEMPTS = 2;

interface RoundGate {
  readonly problems: readonly Problem[];
  /** The tests the round added, with their status. */
  readonly tests: readonly { readonly title: string; readonly status: string }[];
  /** The output of the round's test run, for the diagnosis (REQ-012/S-4). */
  readonly output: string;
  /** The changed tests and support files of the round, in the fix round only. */
  readonly edits?: Pick<RoundTestEdits, "changed" | "support">;
}

/**
 * The red gate of the fix round: the fix findings' criteria, the test files this run changed, and in those files only
 * the tests the round added (hotfix after REQ-012/S-4: an unchanged test of an edited file is not judged).
 */
async function fixRedGate(context: StoryContext, findings: readonly ClassifiedFinding[], baselineFailing: readonly TestRef[]): Promise<RoundGate> {
  const proofs = findings.flatMap((item) => (item.criterion === undefined ? [] : [{ criterion: item.criterion, command: item.proof.command }]));
  return roundTestGate(context, findingCriteria(findings), await fixBudget(context), true, { baselineFailing, proofs });
}

/** The story's tests that fail at the branch tip before the round, by file and title. */
async function baselineFailures(context: StoryContext): Promise<{ failing: TestRef[]; refused: readonly Problem[] }> {
  const files = Object.keys(await storyTestSources(context, context.names.worktree));
  if (files.length === 0) return { failing: [], refused: [] };
  const run = await runStoryTests(context, context.names.worktree, files);
  const failing = run.results.flatMap((result) => result.tests.filter((test) => test.status === "failed").map((test) => ({ file: result.file, title: test.title })));
  return { failing, refused: run.refused };
}

function findingCriteria(findings: readonly ClassifiedFinding[]): string[] {
  return [...new Set(findings.flatMap((item) => (item.criterion === undefined ? [] : [item.criterion])))];
}

/** The story's test budget, else the project's. */
async function fixBudget(context: StoryContext): Promise<number> {
  const parsed = parseSpecText(context.storyText);
  return testBudget(readTestBudget(parsed.ok ? parsed.file.frontMatter["test_budget"] : undefined), readProjectBudget((await nodeFs.readText(join(context.root, ".factory", "project.yaml"))) ?? ""));
}

/** The titles of the story's test files at the branch tip that name each criterion. */
async function titleCounts(context: StoryContext, criteria: readonly string[], hostOnly = false): Promise<Record<string, number>> {
  const sources = Object.entries(await storyTestSources(context, context.names.worktree)).filter(([path]) => !hostOnly || isHostTest(path, context.componentPath));
  const titles = sources.flatMap(([, source]) => testTitles(source));
  return Object.fromEntries(criteria.map((criterion) => [criterion, titles.filter((title) => titleNamesCriterion(title, criterion)).length]));
}

/**
 * The red gate of a ruling once the green commit exists (hotfix during REQ-015/S-4): the code is in, so a test that
 * passes is not refused; the test files the ruling changed must load and pass the linter, as in the fix round.
 */
export async function rulingTestProblems(context: StoryContext): Promise<{ readonly problems: readonly Problem[]; readonly output: string }> {
  const gate = await roundTestGate(context, []);
  return { problems: blockingRedProblems(gate.problems), output: gate.output };
}

/** The changed story test files still present, with their text and their text at `revision`. */
async function changedStoryTests(worktree: string, testDir: string, changed: readonly string[], revision: string): Promise<{ readonly files: readonly string[]; readonly sources: Record<string, string>; readonly before: Record<string, string> }> {
  const existing = new Set(await filesUnder(worktree, testDir));
  const files = storyTestFiles({ naming: [], changed, testDir }).filter((path) => existing.has(path));
  const sources: Record<string, string> = {};
  const before: Record<string, string> = {};
  for (const path of files) {
    sources[path] = (await readTextInside(worktree, path)) ?? "";
    const shown = await git(["show", `${revision}:${path}`], worktree);
    if (shown.code === 0) before[path] = shown.stdout;
  }
  return { files, sources, before };
}

/** The fix round's checks on the test files this run changed, judging only the tests they add. */
async function roundTestGate(context: StoryContext, criteria: readonly string[], budget?: number, judgeEdits = false, inputs: RoundInputs = {}): Promise<RoundGate> {
  const worktree = context.names.worktree;
  const testDir = `${context.componentPath}/test`;
  const changed = await changedFiles(worktree, { renames: false });
  const { files, sources, before: head } = await changedStoryTests(worktree, testDir, changed, "HEAD");
  const run = await runStoryTests(context, worktree, files);
  if (run.refused.length > 0) return { problems: run.refused, tests: [], output: run.output };
  const results = roundResults(run.results, head, sources);
  const edits = judgeEdits ? await testEdits(context, changed, run.results, criteria, inputs) : undefined;
  const problems = checkRed({ changed, testDir, criteria, sources, results, predictedFiles: context.predictedFiles });
  const overBudget =
    budget === undefined
      ? []
      : checkRed({ changed: [], testDir, criteria, sources: { ...(await storyTestSources(context, worktree)), ...sources }, results: [], predictedFiles: context.predictedFiles, budget }).filter((item) => item.code === "RED_OVER_BUDGET");
  const lint = await redLint(worktree, changed.filter((path) => isUnder(path, testDir)), testDir, context.root);
  const types = await redTypeCheck(context, changed, testDir);
  const checks = await runTestChecks(context, worktree);
  const all = [...problems, ...overBudget, ...lint, ...types, ...testCheckProblems(checks.results)];
  return { problems: edits === undefined ? all : [...all, ...edits.problems], tests: results.flatMap((result) => result.tests), output: run.output + checks.output, ...(edits === undefined ? {} : { edits }) };
}

interface RoundInputs {
  readonly baselineFailing?: readonly TestRef[];
  readonly proofs?: readonly FindingProof[];
}

/** What the round did to the files under `test/` it changed, added or deleted, against the baseline tip (REQ-029/S-2). */
async function testEdits(context: StoryContext, changed: readonly string[], results: Parameters<typeof roundTestEdits>[0]["results"], criteria: readonly string[], inputs: RoundInputs): Promise<RoundTestEdits> {
  const worktree = context.names.worktree;
  const testDir = `${context.componentPath}/test`;
  const head: Record<string, string> = {};
  const sources: Record<string, string> = {};
  for (const path of changed.filter((item) => isUnder(item, testDir))) {
    const before = await git(["show", `HEAD:${path}`], worktree);
    if (before.code === 0) head[path] = before.stdout;
    const text = await readTextInside(worktree, path);
    if (text !== undefined) sources[path] = text;
  }
  return roundTestEdits({ head, sources, results, criteria, ...inputs });
}

/** Commits the changes under the test folder only, as the round's review commit; returns the committed paths. */
async function commitRoundTests(worktree: string, testDir: string, message: string): Promise<string[]> {
  const paths = (await changedFiles(worktree, { renames: false })).filter((path) => isUnder(path, testDir));
  await gitOk(["add", "-A", "--", testDir], worktree);
  await gitOk(["commit", "--quiet", "--no-verify", "-m", message, "--", testDir], worktree);
  return paths;
}

/** Replays every proof on the committed round; when the tests alone close all the findings, the checks must pass too. */
async function judgeRound(context: StoryContext, findings: readonly ClassifiedFinding[], tests: RoundGate["tests"]): Promise<FixRoundPlan> {
  const worktree = context.names.worktree;
  const replays = await replayAll(findings, worktree, context.root);
  const plan = fixRoundPlan({ findings, replays, tests });
  const refused = refusedProofs(findings, replays);
  await discardChanges(worktree);
  if (refused.length > 0) return { ...plan, problems: refused };
  if (plan.problems.length > 0 || plan.developer.length > 0) return plan;
  const problems = checkProblems(await runChecks(context));
  await discardChanges(worktree);
  return { ...plan, problems };
}

/**
 * Whether a round commit without its record still holds: its proofs and checks, done again on the worktree at that
 * commit. The tests it added are found against its parent (REQ-074/S-1).
 */
export async function roundHolds(context: StoryContext, commit: string): Promise<boolean> {
  const worktree = context.names.worktree;
  const testDir = `${context.componentPath}/test`;
  const changed = (await gitOk(["diff-tree", "--no-commit-id", "--name-only", "--no-renames", "-r", commit], worktree)).split("\n").filter((path) => path !== "");
  const { files, sources, before: parent } = await changedStoryTests(worktree, testDir, changed, `${commit}~1`);
  const run = await runStoryTests(context, worktree, files);
  if (run.refused.length > 0) return false;
  const tests = roundResults(run.results, parent, sources).flatMap((result) => result.tests);
  const findings = fixFindings(await readSteps(context.root), context.target);
  return (await judgeRound(context, findings, tests)).problems.length === 0;
}

/** Takes a failed round's review commit back, with a `discard` record of its paths, so no stray commit lands. */
async function resetRound(context: StoryContext, clock: Clock, paths: readonly string[]): Promise<void> {
  await gitOk(["reset", "--hard", "--quiet", "HEAD~1"], context.names.worktree);
  await discardChanges(context.names.worktree);
  await appendStep(context.root, { at: clock(), level: context.config.level, target: context.target, step: "discard", paths, reason: DISCARD_REASONS.failedRound });
}

/**
 * Resumes a fix round whose tests are committed and recorded (hotfix after REQ-012/S-7): no test author; the tests must
 * still match their recorded fingerprints; every proof is replayed, the passing ones are closed, and the others go to
 * the developer under the same closing rule.
 */
async function resumeRound(context: StoryContext, clock: Clock, findings: readonly ClassifiedFinding[]): Promise<StepOutcome> {
  const { root, target, names, config } = context;
  const worktree = names.worktree;
  const tampering = await checkIntegrity(context);
  if (tampering.length > 0) {
    await appendStep(root, { at: clock(), level: config.level, target, step: "defect", kind: "test_tampering", problems: tampering.map((item) => recorded(item)) });
    return { ok: false, problems: tampering };
  }
  const replays = await replayAll(findings, worktree, root);
  const open = findings.filter((item, index) => {
    const replay = replays[index];
    return replay === undefined || openProofs([item], [replay]).length > 0;
  });
  await discardChanges(worktree);
  const refused = refusedProofs(findings, replays);
  if (refused.length > 0) return { ok: false, problems: refused };
  if (open.length === 0 && checkProblems(await runChecks(context)).length === 0) {
    await discardChanges(worktree);
    await appendStep(root, { at: clock(), level: config.level, target, step: "review_fixed" });
    return { ok: true, detail: `review closed on resume: ${String(findings.length)} proof${findings.length === 1 ? "" : "s"} pass` };
  }
  return developerStep(context, clock, { step: "review_fixed", subject: `feat(${target}): review fix`, findings: open.length > 0 ? open : findings, proofs: open });
}

/**
 * One fix round (REQ-011/S-4, ADR-0017; hotfixes after REQ-012/S-1 and S-4). A test author writes the round's tests;
 * they are committed, then every finding's proof is replayed. A finding whose proof now succeeds is closed by the
 * tests alone (a test gap); the others go to the developer when each has a new failing test naming its criterion,
 * and the review closes only when their proofs succeed after the fix. A failed round's commit is taken back.
 */
export async function fixStep(context: StoryContext, clock: Clock): Promise<StepOutcome> {
  const { root, target, names, config } = context;
  const worktree = names.worktree;
  const steps = await readSteps(root);
  const findings = fixFindings(steps, target);
  if (findings.length === 0) return { ok: true, detail: `FIX_NOTHING: ${target} has no fix finding to fix` };
  if (!(await exists(worktree))) return { ok: false, problems: [problem("STORY_NOT_STARTED", `${target} has no worktree; run fx story start`, 1)] };
  const commits = await storyCommits(context);
  const start = planFixRound(steps, target, commits.map((commit) => commit.subject));
  await discardLeftovers(context, clock);
  if (start === "resume") return resumeRound(context, clock, findings);
  if (start === "reset") await resetRound(context, clock, commits.at(-1)?.files ?? []);
  await restoreTests(context);
  const testDir = `${context.componentPath}/test`;
  const rules = await Promise.all(context.rules.map(async (id) => ({ id, text: (await nodeFs.readText(join(root, ".factory", "rules", `${id}.md`))) ?? "" })));
  const author = await loadPlaybook("test-author", context.agents["test-author"]);
  if (!author.ok) return { ok: false, problems: [...author.problems] };
  const runners = await namedTestRunners(context);
  const subject = `test(${target}): review`;
  const budget = await fixBudget(context);
  const counts = await titleCounts(context, findingCriteria(findings));
  const hostCounts = await titleCounts(context, findingCriteria(findings), true);
  const baseline = await baselineFailures(context);
  if (baseline.refused.length > 0) return { ok: false, problems: baseline.refused };
  const withFull = (list: readonly Problem[]): readonly Problem[] => [...list, ...fullBudgetProblems({ problems: list, criteria: findingCriteria(findings), titleCounts: counts, hostTitleCounts: hostCounts, budget, target })];
  let problems: readonly Problem[] = [];
  let output = "";
  for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
    if (attempt > 1) await discardChanges(worktree);
    const prompt = fixRedPrompt({ templates: await promptTemplates(), target, storyPath: context.storyPath, storyText: context.storyText, rules, findings, budget, titleCounts: counts, testDir, problems, component: context.componentPath, runners });
    const tip = (await gitOk(["rev-parse", "HEAD"], worktree)).trim();
    const run = await runAgent({ root, agent: "test-author", playbook: author.body, prompt, workdir: worktree, writablePaths: [`${testDir}/**`], readOnlyPaths: [], target, step: "review_red", attempt, ...author.settings });
    const moved = run.ok ? await checkStoryBranch(context, tip) : [];
    if (moved.length > 0) return { ok: false, problems: await appendDefect(context, clock, "branch_moved", moved) };
    if ((await gitOk(["rev-parse", "HEAD"], worktree)).trim() !== tip) await gitOk(["reset", "--soft", tip], worktree);
    if (!run.ok) return { ok: false, problems: run.problems };
    const paused = await usagePause(context, clock, run);
    if (paused.length > 0) return { ok: false, problems: paused };
    const gate = await fixRedGate(context, findings, baseline.failing);
    output = gate.output;
    problems = blockingRedProblems(gate.problems);
    if (problems.length > 0) {
      problems = withFull(problems);
      continue;
    }
    const changedTests = gate.edits?.changed ?? [];
    const supportChanged = gate.edits?.support ?? [];
    const facts: RoundFacts = { ...(changedTests.length > 0 ? { changedTests } : {}), ...(supportChanged.length > 0 ? { supportChanged } : {}) };
    const paths = await commitRoundTests(worktree, testDir, recordMessage(subject, { ...facts }));
    const plan = await judgeRound(context, findings, gate.tests);
    problems = plan.problems;
    if (problems.length > 0) {
      await resetRound(context, clock, paths);
      problems = withFull(problems);
      continue;
    }
    const tests = await testsRecord(context);
    await appendStep(root, { at: clock(), level: config.level, target, step: "review_red", tests, ...facts });
    if (plan.developer.length > 0) return developerStep(context, clock, { step: "review_fixed", subject: `feat(${target}): review fix`, findings: plan.developer, proofs: plan.developer });
    await discardChanges(worktree);
    await appendStep(root, { at: clock(), level: config.level, target, step: "review_fixed" });
    return { ok: true, detail: `review closed by tests: ${String(plan.closed.length)} proof${plan.closed.length === 1 ? "" : "s"} now pass` };
  }
  await discardChanges(worktree);
  return { ok: false, problems: await appendDefect(context, clock, "review_red_failed", problems, output) };
}
