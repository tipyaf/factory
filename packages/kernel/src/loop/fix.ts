import { join } from "node:path";
import { nodeFs } from "../cli/node-fs.ts";
import { runAgent } from "../engine/claude-code.ts";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import { appendStep, readSteps } from "../state/steps.ts";
import { fixFindings } from "../story/fix.ts";
import { fixRedPrompt } from "../story/prompts.ts";
import { checkRed, isUnder, storyTestFiles } from "../story/red.ts";
import type { ClassifiedFinding } from "../story/review.ts";
import { developerStep } from "./green.ts";
import { restoreTests } from "./integrity.ts";
import { discardLeftovers } from "./discard.ts";
import { loadPlaybook, redLint } from "./red.ts";
import type { Clock, StepOutcome } from "./start.ts";
import type { StoryContext } from "./story-context.ts";
import { namedTestRunners, runStoryTests } from "./story-tests.ts";
import { changedFiles, commitAll, discardChanges, filesUnder, fingerprintFiles } from "./worktree.ts";
import { exists, recorded } from "./util.ts";

const ATTEMPTS = 2;

/** The red gate of the fix round: the fix findings' criteria, the test files this run changed. */
async function fixRedGate(context: StoryContext, findings: readonly ClassifiedFinding[]): Promise<Problem[]> {
  const worktree = context.names.worktree;
  const testDir = `${context.componentPath}/test`;
  const changed = await changedFiles(worktree);
  const existing = new Set(await filesUnder(worktree, testDir));
  const files = storyTestFiles({ naming: [], changed, testDir }).filter((path) => existing.has(path));
  const sources: Record<string, string> = {};
  for (const path of files) sources[path] = (await nodeFs.readText(join(worktree, path))) ?? "";
  const { results } = await runStoryTests(context, worktree, files);
  const criteria = [...new Set(findings.flatMap((item) => (item.criterion === undefined ? [] : [item.criterion])))];
  const problems = checkRed({ changed, testDir, criteria, sources, results, predictedFiles: context.predictedFiles });
  return [...problems, ...(await redLint(worktree, changed.filter((path) => isUnder(path, testDir)), testDir))];
}

/** One fix round (REQ-011/S-4, ADR-0017): a test author proves the `fix` findings, then the developer fixes them. */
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
  let red = false;
  for (let attempt = 1; attempt <= ATTEMPTS && !red; attempt += 1) {
    if (attempt > 1) await discardChanges(worktree);
    const prompt = fixRedPrompt({ target, storyPath: context.storyPath, storyText: context.storyText, rules, findings, testDir, problems, component: context.componentPath, runners });
    const run = await runAgent({ root, agent: "test-author", playbook: author.body, prompt, workdir: worktree, writablePaths: [`${testDir}/**`], readOnlyPaths: [], target, step: "review_red", attempt, ...author.settings });
    if (!run.ok) return { ok: false, problems: run.problems };
    problems = await fixRedGate(context, findings);
    red = problems.length === 0;
  }
  if (!red) {
    await appendStep(root, { at: clock(), level: config.level, target, step: "defect", kind: "review_red_failed", problems: problems.map((item) => recorded(item)) });
    return { ok: false, problems };
  }
  await commitAll(worktree, `test(${target}): review`);
  const fingerprints = await fingerprintFiles(worktree, await filesUnder(worktree, testDir));
  await appendStep(root, { at: clock(), level: config.level, target, step: "review_red", fingerprints });
  return developerStep(context, clock, { step: "review_fixed", subject: `feat(${target}): review fix`, findings });
}
