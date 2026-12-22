import { readFile, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { nodeFs } from "../cli/node-fs.ts";
import { git, gitOk } from "../git/git.ts";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import { appendStep, readSteps } from "../state/steps.ts";
import { DEFAULT_INFRA_DELAYS } from "../story/config.ts";
import { acceptanceFixPlan, fixNothingProblem, tipMovedProblem } from "../story/acceptance-fix.ts";
import { checkProblems, greenPrompt, greenWritablePaths, storyTestsPass, type CheckResult } from "../story/green.ts";
import { compareTests } from "../story/integrity.ts";
import { isInfraFailure } from "../story/retry-policy.ts";
import { runAgentWithRetry, usagePause } from "./agent.ts";
import { runChecks } from "./green.ts";
import { checkStoryBranch, protectTests } from "./integrity.ts";
import { promptTemplates } from "./prompt-templates.ts";
import { loadPlaybook } from "./red.ts";
import { restoreOutOfScope, takeSnapshot } from "./scope.ts";
import { linkDependencies, type Clock } from "./start.ts";
import { openStory, type StoryContext } from "./story-context.ts";
import { namedTestRunners, runStoryTests, storyTestPaths } from "./story-tests.ts";
import { commitAll, filesUnder, fingerprintFiles } from "./worktree.ts";
import { recorded } from "./util.ts";
import { sameHeads } from "./state-commit.ts";

export interface FixRound {
  readonly target: string;
  readonly result: "pass" | "fail";
  readonly problems: readonly Problem[];
}

export type AcceptanceFixOutcome = { readonly rounds: readonly FixRound[]; readonly problems: readonly Problem[] };

async function tipOf(root: string, branch: string): Promise<string> {
  return (await git(["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`], root)).stdout.trim();
}

/** Removes a round's worktree and branch, as `checkRequest` removes the worktree of a request check. */
async function removeRound(root: string, worktree: string, branch: string): Promise<void> {
  await git(["worktree", "unlock", worktree], root);
  await git(["worktree", "remove", "--force", "--force", worktree], root);
  await rm(worktree, { recursive: true, force: true });
  await git(["worktree", "prune"], root);
  await git(["branch", "-D", branch], root);
}

interface Attempt {
  readonly problems: readonly Problem[];
  readonly commit?: string;
  /** The round did not happen (usage limit, engine failure): no record, so the story keeps its round. */
  readonly unrecorded?: boolean;
}

/** The developer's runs on the round's worktree, until the story's tests and the checks pass. */
async function developerRuns(context: StoryContext, clock: Clock, baseline: Readonly<Record<string, string>>, failingTests: string): Promise<Attempt> {
  const { root, target, names, config } = context;
  const worktree = names.worktree;
  const testDir = `${context.componentPath}/test`;
  const rules = await Promise.all(context.rules.map(async (id) => ({ id, text: (await nodeFs.readText(join(root, ".factory", "rules", `${id}.md`))) ?? "" })));
  const developer = await loadPlaybook("developer", context.agents["developer"]);
  if (!developer.ok) return { problems: developer.problems };
  const paths = { ...(await protectTests(context)), writablePaths: greenWritablePaths(context.componentPath, context.predictedFiles) };
  const runners = await namedTestRunners(context);
  let failures: CheckResult[] = [];
  for (let attempt = 1; attempt <= config.maxGreenRuns; attempt += 1) {
    const prompt = greenPrompt({ templates: await promptTemplates(), target, storyPath: context.storyPath, storyText: context.storyText, rules, srcDir: `${context.componentPath}/src`, testDir, predictedFiles: context.predictedFiles, failingTests, failures, component: context.componentPath, runners });
    const before = await takeSnapshot(worktree);
    const run = await runAgentWithRetry({ root, agent: "developer", playbook: developer.body, prompt, workdir: worktree, ...paths, target, step: "acceptance_fix", attempt, ...developer.settings }, config.infraRetryDelays ?? DEFAULT_INFRA_DELAYS);
    if (!run.ok) return { problems: run.problems, unrecorded: true };
    const paused = await usagePause(context, clock, run);
    if (paused.length > 0) return { problems: paused, unrecorded: true };
    if (isInfraFailure(run)) return { problems: [problem("ENGINE_FAILED", `the engine failed: exit code ${String(run.exitCode)}, status ${run.status}`, 1)], unrecorded: true };
    const moved = await checkStoryBranch(context, before.head.trim());
    if (moved.length > 0) return { problems: moved };
    const tampering = compareTests(baseline, await fingerprintFiles(worktree, await filesUnder(worktree, testDir)));
    if (tampering.length > 0) return { problems: tampering };
    const outside = await restoreOutOfScope(context, clock, before, paths.writablePaths, "developer");
    failures = [
      ...(outside.length === 0 ? [] : [{ name: "writable paths", ok: false, output: outside.map((path) => `${path} is outside the writable paths and was restored`).join("\n") }]),
      ...(await runChecks(context)).filter((check) => !check.ok),
    ];
    if (failures.length === 0) {
      await commitAll(worktree, `fix(${target}): acceptance`);
      return { problems: [], commit: await gitOk(["rev-parse", "HEAD"], worktree) };
    }
  }
  return { problems: checkProblems(failures) };
}

/** What a round does from the integration tip to the landing; the record and the clean-up are the caller's. */
async function runRound(story: StoryContext, clock: Clock, tip: string, worktree: string, branch: string): Promise<Attempt> {
  const { root, names } = story;
  await gitOk(["worktree", "add", "--quiet", "-b", branch, worktree, tip], root);
  await linkDependencies(root, worktree);
  const context: StoryContext = { ...story, names: { ...names, worktree, storyBranch: branch } };
  const baseline = await fingerprintFiles(worktree, await filesUnder(worktree, `${context.componentPath}/test`));
  const failing = await runStoryTests(context, worktree, await storyTestPaths(context, worktree));
  if (failing.refused.length > 0) return { problems: failing.refused, unrecorded: true };
  if (storyTestsPass(failing.results)) return { problems: [fixNothingProblem(context.target)] };
  const attempt = await developerRuns(context, clock, baseline, failing.output);
  if (attempt.commit === undefined) return attempt;
  const landed = await git(["update-ref", `refs/heads/${names.integrationBranch}`, attempt.commit, tip], root);
  if (landed.code === 0) return { problems: [] };
  return { problems: [tipMovedProblem(names.integrationBranch, tip, await tipOf(root, names.integrationBranch))] };
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** Takes the round's lock file; false when a live run holds it. A lock of a dead process is a crash leftover. */
async function takeLock(path: string): Promise<boolean> {
  for (let tries = 0; tries < 2; tries += 1) {
    try {
      await writeFile(path, String(process.pid), { flag: "wx" });
      return true;
    } catch {
      const holder = Number.parseInt(await readFile(path, "utf8").catch(() => ""), 10);
      if (Number.isInteger(holder) && alive(holder)) return false;
      await rm(path, { force: true });
    }
  }
  return false;
}

/** One fix round of a story, cut from the integration tip, and its `acceptance_fix` record (REQ-027/S-5). */
async function fixRound(story: StoryContext, clock: Clock): Promise<FixRound> {
  const { root, target, names, config } = story;
  const worktree = join(dirname(root), `${basename(root)}.worktrees`, `${names.request}-${names.story}-acceptance`);
  const branch = `fx/${names.request}/${names.story}-acceptance`;
  const lock = join((await gitOk(["rev-parse", "--path-format=absolute", "--git-common-dir"], root)).trim(), `fx-${names.request}-${names.story}-acceptance.lock`);
  if (!(await takeLock(lock))) return { target, result: "fail", problems: [problem("FIX_ROUND_RUNNING", `${target} has a fix round running`, 1)] };
  try {
    await removeRound(root, worktree, branch);
    const tip = await tipOf(root, names.integrationBranch);
    const { problems, unrecorded } = await runRound(story, clock, tip, worktree, branch);
    const result = problems.length === 0 ? "pass" : "fail";
    if (unrecorded !== true) {
      const head = await tipOf(root, names.integrationBranch);
      await appendStep(root, { at: clock(), level: config.level, target, step: "acceptance_fix", result, head, ...(problems.length === 0 ? {} : { problems: problems.map((item) => recorded(item)) }) });
    }
    await removeRound(root, worktree, branch);
    return { target, result, problems };
  } finally {
    await rm(lock, { force: true });
  }
}

/** Gives each story the failed request check names one fix round, one after the other (REQ-027/S-5). */
export async function acceptanceFix(root: string, request: string, clock: Clock): Promise<AcceptanceFixOutcome> {
  const head = await tipOf(root, `fx/${request}/integration`);
  const heads = await sameHeads(root, head);
  const plan = acceptanceFixPlan({ request, head, steps: await readSteps(root), same: (recorded) => heads.has(recorded) });
  const rounds: FixRound[] = [];
  if (plan.problems.length > 0) return { rounds, problems: plan.problems };
  for (const target of plan.rounds) {
    const story = await openStory(root, target);
    if (Array.isArray(story)) return { rounds, problems: story };
    rounds.push(await fixRound(story, clock));
  }
  return { rounds, problems: [] };
}
