import { join } from "node:path";
import { nodeFs } from "../cli/node-fs.ts";
import { runAgent } from "../engine/claude-code.ts";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import { appendStep, readSteps } from "../state/steps.ts";
import { checkProblems } from "../story/green.ts";
import { fixFindings, gapProblems, isTestGap } from "../story/fix.ts";
import { fixRedPrompt } from "../story/prompts.ts";
import { checkRed, isUnder, storyTestFiles } from "../story/red.ts";
import type { ClassifiedFinding, Replay } from "../story/review.ts";
import { gitOk } from "../git/git.ts";
import { developerStep, runChecks } from "./green.ts";
import { replayProof } from "./review.ts";
import { restoreTests } from "./integrity.ts";
import { discardLeftovers } from "./discard.ts";
import { appendDefect } from "./diagnose.ts";
import { loadPlaybook, redLint } from "./red.ts";
import type { Clock, StepOutcome } from "./start.ts";
import type { StoryContext } from "./story-context.ts";
import { namedTestRunners, runStoryTests } from "./story-tests.ts";
import { changedFiles, commitAll, discardChanges, filesUnder, fingerprintFiles } from "./worktree.ts";
import { exists } from "./util.ts";

const ATTEMPTS = 2;

/** The red gate of the fix round: the fix findings' criteria, the test files this run changed. */
async function fixRedGate(context: StoryContext, findings: readonly ClassifiedFinding[]): Promise<{ problems: Problem[]; output: string }> {
  const worktree = context.names.worktree;
  const testDir = `${context.componentPath}/test`;
  const changed = await changedFiles(worktree);
  const existing = new Set(await filesUnder(worktree, testDir));
  const files = storyTestFiles({ naming: [], changed, testDir }).filter((path) => existing.has(path));
  const sources: Record<string, string> = {};
  for (const path of files) sources[path] = (await nodeFs.readText(join(worktree, path))) ?? "";
  const { results, output } = await runStoryTests(context, worktree, files);
  const criteria = [...new Set(findings.flatMap((item) => (item.criterion === undefined ? [] : [item.criterion])))];
  const problems = checkRed({ changed, testDir, criteria, sources, results, predictedFiles: context.predictedFiles });
  return { problems: [...problems, ...(await redLint(worktree, changed.filter((path) => isUnder(path, testDir)), testDir))], output };
}

/**
 * Closes test-gap findings without a developer run (hotfix after REQ-012/S-1): replays each finding's proof on the
 * worktree with the new tests, then runs the developer checks. Empty when every proof succeeds and every check passes.
 */
async function closeTestGap(context: StoryContext, findings: readonly ClassifiedFinding[]): Promise<Problem[]> {
  const replays: Replay[] = [];
  for (const item of findings) replays.push(await replayProof(item.proof.command, context.names.worktree));
  const proofs = gapProblems(findings, replays);
  if (proofs.length > 0) return proofs;
  return checkProblems(await runChecks(context));
}

/**
 * One fix round (REQ-011/S-4, ADR-0017): a test author proves the `fix` findings, then the developer fixes them.
 * When the new tests already pass, the findings are test gaps: they are closed by the tests alone once every proof
 * succeeds and the checks pass (hotfix after REQ-012/S-1).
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
  let problems: Problem[] = [];
  let output = "";
  let red = false;
  let gap = false;
  for (let attempt = 1; attempt <= ATTEMPTS && !red && !gap; attempt += 1) {
    if (attempt > 1) await discardChanges(worktree);
    const prompt = fixRedPrompt({ target, storyPath: context.storyPath, storyText: context.storyText, rules, findings, testDir, problems, component: context.componentPath, runners });
    const run = await runAgent({ root, agent: "test-author", playbook: author.body, prompt, workdir: worktree, writablePaths: [`${testDir}/**`], readOnlyPaths: [], target, step: "review_red", attempt, ...author.settings });
    if (!run.ok) return { ok: false, problems: run.problems };
    ({ problems, output } = await fixRedGate(context, findings));
    red = problems.length === 0;
    if (!red && isTestGap(problems)) {
      problems = await closeTestGap(context, findings);
      gap = problems.length === 0;
    }
  }
  if (!red && !gap) {
    await appendDefect(context, clock, "review_red_failed", problems, output);
    return { ok: false, problems };
  }
  const subject = `test(${target}): review`;
  if (gap) {
    await gitOk(["add", "-A", "--", testDir], worktree);
    await gitOk(["commit", "--quiet", "--no-verify", "-m", subject, "--", testDir], worktree);
  } else {
    await commitAll(worktree, subject);
  }
  const fingerprints = await fingerprintFiles(worktree, await filesUnder(worktree, testDir));
  await appendStep(root, { at: clock(), level: config.level, target, step: "review_red", fingerprints });
  if (!gap) return developerStep(context, clock, { step: "review_fixed", subject: `feat(${target}): review fix`, findings });
  await discardLeftovers(context, clock);
  await appendStep(root, { at: clock(), level: config.level, target, step: "review_fixed" });
  return { ok: true, detail: `test gap closed by tests: ${String(findings.length)} proof${findings.length === 1 ? "" : "s"} now pass` };
}
