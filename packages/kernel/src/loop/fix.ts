import { join } from "node:path";
import { nodeFs } from "../cli/node-fs.ts";
import { runAgent } from "../engine/claude-code.ts";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import { appendStep, readSteps } from "../state/steps.ts";
import { checkProblems } from "../story/green.ts";
import { blockingRedProblems, fixFindings, fixRoundPlan, roundResults } from "../story/fix.ts";
import { fixRedPrompt } from "../story/prompts.ts";
import { checkRed, isUnder, storyTestFiles } from "../story/red.ts";
import type { ClassifiedFinding } from "../story/review.ts";
import { git, gitOk } from "../git/git.ts";
import { developerStep, runChecks } from "./green.ts";
import { replayAll } from "./review.ts";
import { restoreTests } from "./integrity.ts";
import { appendDefect } from "./diagnose.ts";
import { discardLeftovers } from "./discard.ts";
import { loadPlaybook, redLint } from "./red.ts";
import type { Clock, StepOutcome } from "./start.ts";
import type { StoryContext } from "./story-context.ts";
import { namedTestRunners, runStoryTests } from "./story-tests.ts";
import { changedFiles, discardChanges, filesUnder, fingerprintFiles } from "./worktree.ts";
import { exists } from "./util.ts";

const ATTEMPTS = 2;

interface RoundGate {
  readonly problems: readonly Problem[];
  /** The tests the round added, with their status. */
  readonly tests: readonly { readonly title: string; readonly status: string }[];
  /** The output of the round's test run, for the diagnosis (REQ-012/S-4). */
  readonly output: string;
}

/**
 * The red gate of the fix round: the fix findings' criteria, the test files this run changed, and in those files only
 * the tests the round added (hotfix after REQ-012/S-4: an unchanged test of an edited file is not judged).
 */
async function fixRedGate(context: StoryContext, findings: readonly ClassifiedFinding[]): Promise<RoundGate> {
  const worktree = context.names.worktree;
  const testDir = `${context.componentPath}/test`;
  const changed = await changedFiles(worktree);
  const existing = new Set(await filesUnder(worktree, testDir));
  const files = storyTestFiles({ naming: [], changed, testDir }).filter((path) => existing.has(path));
  const sources: Record<string, string> = {};
  const head: Record<string, string> = {};
  for (const path of files) {
    sources[path] = (await nodeFs.readText(join(worktree, path))) ?? "";
    const before = await git(["show", `HEAD:${path}`], worktree);
    if (before.code === 0) head[path] = before.stdout;
  }
  const run = await runStoryTests(context, worktree, files);
  const results = roundResults(run.results, head);
  const criteria = [...new Set(findings.flatMap((item) => (item.criterion === undefined ? [] : [item.criterion])))];
  const problems = checkRed({ changed, testDir, criteria, sources, results, predictedFiles: context.predictedFiles });
  const lint = await redLint(worktree, changed.filter((path) => isUnder(path, testDir)), testDir);
  return { problems: [...problems, ...lint], tests: results.flatMap((result) => result.tests), output: run.output };
}

/** Commits the changes under the test folder only, as the round's review commit; returns the committed paths. */
async function commitRoundTests(worktree: string, testDir: string, subject: string): Promise<string[]> {
  const paths = (await changedFiles(worktree)).filter((path) => isUnder(path, testDir));
  await gitOk(["add", "-A", "--", testDir], worktree);
  await gitOk(["commit", "--quiet", "--no-verify", "-m", subject, "--", testDir], worktree);
  return paths;
}

/** Takes a failed round's review commit back, with a `discard` record of its paths, so no stray commit lands. */
async function resetRound(context: StoryContext, clock: Clock, paths: readonly string[]): Promise<void> {
  await gitOk(["reset", "--hard", "--quiet", "HEAD~1"], context.names.worktree);
  await discardChanges(context.names.worktree);
  await appendStep(context.root, { at: clock(), level: context.config.level, target: context.target, step: "discard", paths });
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
  await discardLeftovers(context, clock);
  await restoreTests(context);
  const testDir = `${context.componentPath}/test`;
  const rules = await Promise.all(context.rules.map(async (id) => ({ id, text: (await nodeFs.readText(join(root, ".factory", "rules", `${id}.md`))) ?? "" })));
  const author = await loadPlaybook("test-author", context.agents["test-author"]);
  if (!author.ok) return { ok: false, problems: [...author.problems] };
  const runners = await namedTestRunners(context);
  const subject = `test(${target}): review`;
  let problems: readonly Problem[] = [];
  let output = "";
  for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
    if (attempt > 1) await discardChanges(worktree);
    const prompt = fixRedPrompt({ target, storyPath: context.storyPath, storyText: context.storyText, rules, findings, testDir, problems, component: context.componentPath, runners });
    const run = await runAgent({ root, agent: "test-author", playbook: author.body, prompt, workdir: worktree, writablePaths: [`${testDir}/**`], readOnlyPaths: [], target, step: "review_red", attempt, ...author.settings });
    if (!run.ok) return { ok: false, problems: run.problems };
    const gate = await fixRedGate(context, findings);
    output = gate.output;
    problems = blockingRedProblems(gate.problems);
    if (problems.length > 0) continue;
    const paths = await commitRoundTests(worktree, testDir, subject);
    const plan = fixRoundPlan({ findings, replays: await replayAll(findings, worktree), tests: gate.tests });
    await discardChanges(worktree);
    if (plan.problems.length === 0 && plan.developer.length === 0) problems = checkProblems(await runChecks(context));
    else problems = plan.problems;
    if (problems.length > 0) {
      await resetRound(context, clock, paths);
      continue;
    }
    const fingerprints = await fingerprintFiles(worktree, await filesUnder(worktree, testDir));
    await appendStep(root, { at: clock(), level: config.level, target, step: "review_red", fingerprints });
    if (plan.developer.length > 0) return developerStep(context, clock, { step: "review_fixed", subject: `feat(${target}): review fix`, findings: plan.developer, proofs: plan.developer });
    await discardChanges(worktree);
    await appendStep(root, { at: clock(), level: config.level, target, step: "review_fixed" });
    return { ok: true, detail: `review closed by tests: ${String(plan.closed.length)} proof${plan.closed.length === 1 ? "" : "s"} now pass` };
  }
  await appendDefect(context, clock, "review_red_failed", problems, output);
  return { ok: false, problems: [...problems] };
}
