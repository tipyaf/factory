import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { nodeFs } from "../cli/node-fs.ts";
import { runAgent } from "../engine/claude-code.ts";
import type { Problem } from "../spec/read.ts";
import { appendStep } from "../state/steps.ts";
import { redPrompt } from "../story/prompts.ts";
import { checkRed } from "../story/red.ts";
import { discardLeftovers } from "./discard.ts";
import type { Clock, StepOutcome } from "./start.ts";
import type { StoryContext } from "./story-context.ts";
import { runStoryTests, storyTestPaths, storyTestSources } from "./story-tests.ts";
import { changedFiles, commitAll, discardChanges, filesUnder, fingerprintFiles } from "./worktree.ts";
import { exists, recorded } from "./util.ts";

const ATTEMPTS = 2;

export async function playbook(name: string): Promise<string> {
  return readFile(new URL(`../../playbooks/${name}.md`, import.meta.url), "utf8");
}

/** The red gate on the worktree as it is (REQ-004/S-3). */
export async function redGate(context: StoryContext): Promise<Problem[]> {
  const worktree = context.names.worktree;
  const sources = await storyTestSources(context, worktree);
  const { results } = await runStoryTests(context, worktree, await storyTestPaths(context, worktree));
  return checkRed({
    changed: await changedFiles(worktree),
    testDir: `${context.componentPath}/test`,
    criteria: context.criteria,
    sources,
    results,
    predictedFiles: context.predictedFiles,
  });
}

/** Runs the test author, checks the red gate, commits a good red; one retry, then a defect. */
export async function redStep(context: StoryContext, clock: Clock): Promise<StepOutcome> {
  const { root, target, names, config } = context;
  const worktree = names.worktree;
  if (!(await exists(worktree))) return { ok: false, problems: [{ code: "STORY_NOT_STARTED", message: `${target} has no worktree; run fx story start`, line: 1 }] };
  await discardLeftovers(context, clock);
  const testDir = `${context.componentPath}/test`;
  const rules = await Promise.all(context.rules.map(async (id) => ({ id, text: (await nodeFs.readText(join(root, ".factory", "rules", `${id}.md`))) ?? "" })));
  const helpers = (await filesUnder(worktree, testDir)).filter((path) => !/\.test\.[cm]?[jt]sx?$/.test(path));
  const author = await playbook("test-author");
  let problems: Problem[] = [];
  for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
    if (attempt > 1) await discardChanges(worktree);
    const prompt = redPrompt({ target, storyPath: context.storyPath, storyText: context.storyText, rules, testDir, helpers, problems });
    const run = await runAgent({ root, agent: "test-author", playbook: author, prompt, workdir: worktree, writablePaths: [`${testDir}/**`], readOnlyPaths: [], target, step: "red", attempt, ...context.agents["test-author"] });
    if (!run.ok) return { ok: false, problems: run.problems };
    problems = await redGate(context);
    if (problems.length === 0) {
      await commitAll(worktree, `test(${target}): red`);
      const fingerprints = await fingerprintFiles(worktree, await filesUnder(worktree, testDir));
      await appendStep(root, { at: clock(), level: config.level, target, step: "red", fingerprints });
      return { ok: true, detail: `red committed after ${String(attempt)} run${attempt === 1 ? "" : "s"}` };
    }
  }
  await appendStep(root, { at: clock(), level: config.level, target, step: "defect", kind: "red_failed", problems: problems.map((item) => recorded(item)) });
  return { ok: false, problems };
}
