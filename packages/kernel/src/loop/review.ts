import { spawn } from "node:child_process";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { nodeFs } from "../cli/node-fs.ts";
import { runAgent } from "../engine/claude-code.ts";
import { usagePause } from "./agent.ts";
import { proofEnv } from "../engine/env.ts";
import { git } from "../git/git.ts";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import { appendStep, readSteps } from "../state/steps.ts";
import { reviewPrompt } from "../story/prompts.ts";
import { classifyFindings, isMutationProof, readReview, type Replay } from "../story/review.ts";
import { hasStep } from "../story/steps.ts";
import { restoreOutOfScope, takeSnapshot } from "./scope.ts";
import { discardChanges } from "./worktree.ts";
import { promptTemplates } from "./prompt-templates.ts";
import { loadPlaybook } from "./red.ts";
import type { Clock, StepOutcome } from "./start.ts";
import type { StoryContext } from "./story-context.ts";
import { namedTestRunners, profileMutation } from "./story-tests.ts";
import { exists, recorded } from "./util.ts";

const REVIEW_FILE = ".fx/review.yaml";
const ATTEMPTS = 2;

const REPLAY_TIMEOUT_MS = 120_000;

/** Kills a process group; it may be gone already. */
function killGroup(pid: number | undefined): void {
  if (pid === undefined) return;
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    // The group has exited since the timer fired.
  }
}

/**
 * Runs a finding's proof command with `sh -c` from the worktree, with only the allowlisted variables of the
 * environment (`proofEnv`), so no token of `fx` reaches it. The command runs in its own process group: at the timeout
 * the whole group is killed, so a child such as a test runner does not outlive it.
 */
export function replayProof(command: string, worktree: string, timeoutMs = REPLAY_TIMEOUT_MS): Promise<Replay> {
  return new Promise((resolve) => {
    let timedOut = false;
    const child = spawn("sh", ["-c", command], { cwd: worktree, env: proofEnv(process.env), stdio: "ignore", detached: true });
    const timer = setTimeout(() => {
      timedOut = true;
      killGroup(child.pid);
    }, timeoutMs);
    const finish = (replay: Replay): void => {
      clearTimeout(timer);
      resolve(replay);
    };
    child.on("error", () => {
      finish({ exitCode: 127, timedOut: false });
    });
    child.on("close", (code) => {
      finish({ exitCode: code ?? 1, timedOut });
    });
  });
}

/** Replays every finding's proof on the worktree as it is, in order. */
export async function replayAll(findings: readonly { readonly proof: { readonly command: string } }[], worktree: string): Promise<Replay[]> {
  const replays: Replay[] = [];
  for (const item of findings) replays.push(await replayProof(item.proof.command, worktree));
  return replays;
}

/** Reads and deletes the review file. */
async function takeReview(worktree: string): Promise<ReturnType<typeof readReview>> {
  const file = join(worktree, REVIEW_FILE);
  const text = await nodeFs.readText(file);
  if (text === undefined) return { problems: [problem("REVIEW_INVALID", `${REVIEW_FILE} was not written`, 1)] };
  await rm(file, { force: true });
  return readReview(text);
}

/** Runs the reviewer once on a green story and records its classified findings (REQ-011/S-3). */
export async function reviewStep(context: StoryContext, clock: Clock): Promise<StepOutcome> {
  const { root, target, names, config } = context;
  const worktree = names.worktree;
  const steps = await readSteps(root);
  if (!hasStep(steps, target, "green")) return { ok: false, problems: [problem("GREEN_MISSING", `${target} has no green step record; run fx story green`, 1)] };
  if (hasStep(steps, target, "review")) return { ok: true, detail: `REVIEW_DONE: ${target} was already reviewed` };
  if (!(await exists(worktree))) return { ok: false, problems: [problem("STORY_NOT_STARTED", `${target} has no worktree; run fx story start`, 1)] };
  const reviewer = await loadPlaybook("reviewer", context.agents["reviewer"]);
  if (!reviewer.ok) return { ok: false, problems: [...reviewer.problems] };
  const rules = await Promise.all(context.rules.map(async (id) => ({ id, text: (await nodeFs.readText(join(root, ".factory", "rules", `${id}.md`))) ?? "" })));
  const runners = await namedTestRunners(context);
  const diff = (await git(["diff", names.integrationBranch], worktree)).stdout;
  let problems: readonly Problem[] = [];
  for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
    if (attempt > 1) await discardChanges(worktree);
    const prompt = reviewPrompt({ templates: await promptTemplates(), target, storyPath: context.storyPath, storyText: context.storyText, rules, diff, problems, component: context.componentPath, runners });
    const before = await takeSnapshot(worktree);
    const run = await runAgent({ root, agent: "reviewer", playbook: reviewer.body, prompt, workdir: worktree, writablePaths: [REVIEW_FILE], readOnlyPaths: [], target, step: "review", attempt, ...reviewer.settings });
    if (!run.ok) return { ok: false, problems: run.problems };
    const paused = await usagePause(context, clock, run);
    if (paused.length > 0) return { ok: false, problems: paused };
    await restoreOutOfScope(context, clock, before, [REVIEW_FILE], "reviewer");
    const read = await takeReview(worktree);
    if (read.findings === undefined) {
      problems = read.problems;
      continue;
    }
    const mutation = await profileMutation(context);
    const replays: Replay[] = [];
    for (const item of read.findings) {
      replays.push(isMutationProof(item.proof.command, mutation) ? { exitCode: 1, timedOut: false } : await replayProof(item.proof.command, worktree));
    }
    const findings = classifyFindings(read.findings, replays, context.criteria, mutation);
    await appendStep(root, { at: clock(), level: config.level, target, step: "review", findings });
    const lines = findings.map((item) => `${item.class} ${item.severity} ${item.title}`);
    return { ok: true, detail: `${String(findings.length)} finding${findings.length === 1 ? "" : "s"}${lines.map((line) => `\n  ${line}`).join("")}` };
  }
  await appendStep(root, { at: clock(), level: config.level, target, step: "defect", kind: "review_failed", problems: problems.map((item) => recorded(item)) });
  return { ok: false, problems };
}
