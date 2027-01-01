import { join } from "node:path";
import { nodeFs } from "../cli/node-fs.ts";
import { runAgent } from "../engine/claude-code.ts";
import { unfinishedRun, usagePause } from "./agent.ts";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import { appendStep, readSteps } from "../state/steps.ts";
import { recordMessage } from "../story/adopt.ts";
import { openDispute, readRuling, rulingProblems, type Ruling } from "../story/dispute.ts";
import { disputePrompt } from "../story/prompts.ts";
import { appendDefect } from "./diagnose.ts";
import { rulingTestProblems } from "./fix.ts";
import { storyCommits } from "./land.ts";
import { commitRecorded } from "./committing.ts";
import { discardInStep, discardLeftovers } from "./discard.ts";
import { clearHandoff, takeHandoff } from "./inside.ts";
import { checkIntegrity, restoreTests, runOnStoryBranch, testsRecord } from "./integrity.ts";
import { loadPlaybook, redGate } from "./red.ts";
import type { Clock, StepOutcome } from "./start.ts";
import type { StoryContext } from "./story-context.ts";
import { namedTestRunners } from "./story-tests.ts";
import { changedFiles } from "./worktree.ts";
import { exists } from "./util.ts";
import { promptTemplates } from "./prompt-templates.ts";

const RULING_FILE = ".fx/ruling.yaml";
const ATTEMPTS = 2;

/** Reads and deletes the ruling file. */
async function takeRuling(worktree: string): Promise<{ ruling?: Ruling; problems: readonly Problem[] }> {
  const text = await takeHandoff(worktree, RULING_FILE);
  return text === undefined ? { problems: [problem("RULING_INVALID", `${RULING_FILE} was not written`, 1)] } : readRuling(text);
}

/**
 * Runs the test author on the open dispute; one retry, then a defect (REQ-009/S-5). Once the green commit exists (a
 * dispute of the fix round's developer), an accepted ruling is judged by the fix round's test gate, not the red gate.
 */
export async function arbitrateStep(context: StoryContext, clock: Clock): Promise<StepOutcome> {
  const { root, target, names, config } = context;
  const worktree = names.worktree;
  if (!(await exists(worktree))) return { ok: false, problems: [problem("STORY_NOT_STARTED", `${target} has no worktree; run fx story start`, 1)] };
  const dispute = openDispute(await readSteps(root), target);
  if (dispute?.n === undefined || dispute.test === undefined || dispute.title === undefined || dispute.criterion === undefined || dispute.claim === undefined || dispute.evidence === undefined) {
    return { ok: false, problems: [problem("DISPUTE_NONE", `${target} has no open dispute`, 1)] };
  }
  const n = dispute.n;
  const input = { test: dispute.test, title: dispute.title, criterion: dispute.criterion, claim: dispute.claim, evidence: dispute.evidence };
  await restoreTests(context);
  await discardLeftovers(context, clock);
  const testDir = `${context.componentPath}/test`;
  const rules = await Promise.all(context.rules.map(async (id) => ({ id, text: (await nodeFs.readText(join(root, ".factory", "rules", `${id}.md`))) ?? "" })));
  const author = await loadPlaybook("test-author", context.agents["test-author"]);
  if (!author.ok) return { ok: false, problems: [...author.problems] };
  const runners = await namedTestRunners(context);
  const afterGreen = (await storyCommits(context)).some((commit) => commit.subject === `feat(${target}): green`);
  const tampering = await checkIntegrity(context);
  if (tampering.length > 0) return { ok: false, problems: await appendDefect(context, clock, "test_tampering", tampering) };
  let problems: readonly Problem[] = [];
  let output = "";
  for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
    if (attempt > 1) await discardInStep(context, clock);
    const prompt = disputePrompt({ templates: await promptTemplates(), target, storyPath: context.storyPath, storyText: context.storyText, rules, testDir, n, dispute: input, problems, component: context.componentPath, runners });
    // An older dispute, or the run before this one, may have left a ruling: only the file of this run counts.
    await clearHandoff(worktree, RULING_FILE);
    const run = await runOnStoryBranch(context, clock, runAgent, { root, agent: "test-author", playbook: author.body, prompt, workdir: worktree, writablePaths: [`${testDir}/**`, RULING_FILE], readOnlyPaths: [], target, step: "arbitrate", attempt, ...author.settings });
    if (!run.ok) return { ok: false, problems: run.problems };
    const paused = await usagePause(context, clock, run);
    if (paused.length > 0) return { ok: false, problems: paused };
    const taken = await takeRuling(worktree);
    const unfinished = unfinishedRun(run);
    const read = unfinished.length > 0 ? { problems: unfinished } : taken;
    if (read.ruling === undefined) {
      problems = [...read.problems];
      continue;
    }
    const { ruling } = read;
    const changed = await changedFiles(worktree);
    problems = rulingProblems({ verdict: ruling.verdict, changed, testDir });
    if (problems.length === 0 && ruling.verdict === "accepted") {
      ({ problems, output } = afterGreen ? await rulingTestProblems(context) : await redGate(context));
    }
    if (problems.length > 0) continue;
    if (ruling.verdict === "rejected") {
      await appendStep(root, { at: clock(), level: config.level, target, step: "ruling", n, verdict: "rejected", reason: ruling.reason });
      return { ok: true, detail: `dispute ${String(n)} rejected` };
    }
    await commitRecorded(context, clock, recordMessage(`test(${target}): dispute ${String(n)}`, { n }), { of: "ruling", n });
    const tests = await testsRecord(context);
    await appendStep(root, { at: clock(), level: config.level, target, step: "ruling", n, verdict: "accepted", reason: ruling.reason, tests });
    return { ok: true, detail: `dispute ${String(n)} accepted` };
  }
  await discardInStep(context, clock);
  return { ok: false, problems: await appendDefect(context, clock, "ruling_failed", problems, output) };
}
