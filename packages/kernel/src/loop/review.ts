import { realpath, rm } from "node:fs/promises";
import { join } from "node:path";
import { nodeFs } from "../cli/node-fs.ts";
import { runAgent } from "../engine/claude-code.ts";
import { unfinishedRun, usagePause } from "./agent.ts";
import { git, gitOk } from "../git/git.ts";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import { RAW_DIR } from "../measure/record.ts";
import { appendStep, readSteps } from "../state/steps.ts";
import { refusedProofs } from "../story/fix.ts";
import { reviewDiff, reviewPrompt } from "../story/prompts.ts";
import { unreadProblems } from "../story/shown-diff.ts";
import { attemptSteps, classifyFindings, currentReview, isMutationProof, proofInReplay, readReview, replayMacosList, type Replay } from "../story/review.ts";
import { restoreOutOfScope, takeSnapshot } from "./scope.ts";
import { discardInStep, discardLeftovers } from "./discard.ts";
import { clearHandoff, readTextInside, removeInside, takeHandoff, writeInside } from "./inside.ts";
import { storyCommits } from "./land.ts";
import { linkDependencies } from "./start.ts";
import { filesUnder } from "./worktree.ts";
import { promptTemplates } from "./prompt-templates.ts";
import { loadPlaybook } from "./red.ts";
import { runOnStoryBranch } from "./integrity.ts";
import { runSandboxed } from "./sandboxed.ts";
import type { Clock, StepOutcome } from "./start.ts";
import type { StoryContext } from "./story-context.ts";
import { namedTestRunners, profileMutation, storyDiff } from "./story-tests.ts";
import { exists, recorded } from "./util.ts";

const REVIEW_FILE = ".fx/review.yaml";
/** The whole diff, for the reviewer: the sandbox hides git from it, and no file of the worktree holds a removed line. */
const DIFF_FILE = ".fx/story.diff";
const PROOFS_DIR = ".fx/proofs";
const ATTEMPTS = 2;
const MACOS_LIST = "scripts/macos-integration-tests.txt";

const REPLAY_TIMEOUT_MS = 120_000;
const OUTPUT_TAIL = 2000;

/**
 * Runs a finding's proof command with `sh -c` from the worktree, in the story-loop sandbox and with only the allowlisted
 * variables of the environment (`proofEnv`). It runs in its own process group: at the timeout the whole group is killed,
 * so a child such as a test runner does not outlive it. `root` is the story's main checkout, from the story context: the
 * sandbox never guesses it from the worktree, which the proof itself can change.
 */
export async function replayProof(command: string, worktree: string, root: string, timeoutMs = REPLAY_TIMEOUT_MS): Promise<Replay> {
  const { exitCode, timedOut } = await replayWithOutput(command, worktree, root, timeoutMs);
  return { exitCode, timedOut };
}

/** `replayProof` with the tail of what the proof wrote. */
async function replayWithOutput(command: string, worktree: string, root: string, timeoutMs = REPLAY_TIMEOUT_MS): Promise<Replay> {
  const run = await runSandboxed("sh -c", [command], worktree, { root, timeoutMs });
  return { exitCode: run.code, timedOut: run.timedOut ?? false, output: run.output.slice(-OUTPUT_TAIL) };
}

/** Replays every finding's proof on the worktree as it is, in order, with the story's main checkout `root`. */
export async function replayAll(findings: readonly { readonly proof: { readonly command: string } }[], worktree: string, root: string): Promise<Replay[]> {
  const replays: Replay[] = [];
  for (const item of findings) replays.push(await replayWithOutput(item.proof.command, worktree, root));
  return replays;
}

/**
 * Replays the proofs of a fix round on the round's commit with the component's test folder as the review saw it: the
 * tree of the latest `feat(<target>): green` commit. The replay runs in a detached worktree beside the story's, which is
 * removed at the end; the story worktree is not touched. Without a green commit it replays on the worktree as it is.
 */
export async function replayOnReviewedTests(findings: readonly { readonly proof: { readonly command: string } }[], context: StoryContext): Promise<Replay[]> {
  const { root, target, names, componentPath } = context;
  const worktree = names.worktree;
  const green = (await storyCommits(context)).filter((commit) => commit.subject === `feat(${target}): green`).at(-1);
  if (green === undefined) return replayAll(findings, worktree, root);
  const replayTree = `${worktree}.proofs`;
  const registered = (await gitOk(["worktree", "list", "--porcelain"], root)).split("\n").includes(`worktree ${replayTree}`);
  if (registered) {
    await git(["worktree", "unlock", replayTree], root);
    await git(["worktree", "remove", "--force", "--force", replayTree], root);
  }
  await rm(replayTree, { recursive: true, force: true });
  await gitOk(["worktree", "prune"], root);
  const head = (await gitOk(["rev-parse", "HEAD"], worktree)).trim();
  await gitOk(["worktree", "add", "--detach", "--quiet", replayTree, head], root);
  try {
    const folder = `${componentPath}/test`;
    await gitOk(["rm", "-r", "-q", "--cached", "--ignore-unmatch", "--", folder], replayTree);
    await removeInside(replayTree, folder);
    await gitOk(["checkout", green.sha, "--", folder], replayTree);
    const list = await readTextInside(replayTree, MACOS_LIST);
    if (list !== undefined) {
      const present = new Set(await filesUnder(replayTree, "."));
      await writeInside(replayTree, MACOS_LIST, replayMacosList(list, (entry) => present.has(entry)));
    }
    await linkDependencies(root, replayTree);
    const real = await realpath(worktree);
    const paths = { story: [worktree, real].sort((a, b) => b.length - a.length), replay: [] as string[] };
    paths.replay = paths.story.map((path) => `${path}.proofs`);
    const inReplay = findings.map((item) => ({ proof: { command: proofInReplay(item.proof.command, paths) } }));
    return await replayAll(inReplay, replayTree, root);
  } finally {
    await git(["worktree", "remove", "--force", replayTree], root);
  }
}

/** Reads and deletes the review file. */
async function takeReview(worktree: string): Promise<ReturnType<typeof readReview>> {
  const text = await takeHandoff(worktree, REVIEW_FILE);
  return text === undefined ? { problems: [problem("REVIEW_INVALID", `${REVIEW_FILE} was not written`, 1)] } : readReview(text);
}

/** Runs the reviewer once on a green story and records its classified findings (REQ-011/S-3). */
export async function reviewStep(context: StoryContext, clock: Clock): Promise<StepOutcome> {
  const { root, target, names, config } = context;
  const worktree = names.worktree;
  const steps = await readSteps(root);
  if (!attemptSteps(steps, target).some((record) => record.step === "green")) return { ok: false, problems: [problem("GREEN_MISSING", `${target} has no green step record; run fx story green`, 1)] };
  if (currentReview(steps, target) !== undefined) return { ok: true, detail: `REVIEW_DONE: ${target} was already reviewed` };
  if (!(await exists(worktree))) return { ok: false, problems: [problem("STORY_NOT_STARTED", `${target} has no worktree; run fx story start`, 1)] };
  const reviewer = await loadPlaybook("reviewer", context.agents["reviewer"]);
  if (!reviewer.ok) return { ok: false, problems: [...reviewer.problems] };
  const rules = await Promise.all(context.rules.map(async (id) => ({ id, text: (await nodeFs.readText(join(root, ".factory", "rules", `${id}.md`))) ?? "" })));
  const runners = await namedTestRunners(context);
  await discardLeftovers(context, clock);
  const diff = await storyDiff(context, worktree);
  const { missing } = reviewDiff(diff, context.componentPath);
  let problems: readonly Problem[] = [];
  for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
    if (attempt > 1) await discardInStep(context, clock);
    const prompt = reviewPrompt({ templates: await promptTemplates(), target, storyPath: context.storyPath, storyText: context.storyText, rules, diff, problems, component: context.componentPath, runners });
    // A crash, or the run before this one, may have left a review: only the file of this run counts.
    await clearHandoff(worktree, REVIEW_FILE);
    const before = await takeSnapshot(worktree);
    // Written after the snapshot and removed before the scope check and the proofs: neither ever sees it.
    await clearHandoff(worktree, DIFF_FILE);
    await writeInside(worktree, DIFF_FILE, diff);
    const run = await runOnStoryBranch(context, clock, runAgent, { root, agent: "reviewer", playbook: reviewer.body, prompt, workdir: worktree, writablePaths: [REVIEW_FILE], readOnlyPaths: [], target, step: "review", attempt, ...reviewer.settings });
    await clearHandoff(worktree, DIFF_FILE);
    if (!run.ok) {
      await clearHandoff(worktree, PROOFS_DIR);
      return { ok: false, problems: run.problems };
    }
    const paused = await usagePause(context, clock, run);
    if (paused.length > 0) {
      await clearHandoff(worktree, PROOFS_DIR);
      return { ok: false, problems: paused };
    }
    await restoreOutOfScope(context, clock, before, [REVIEW_FILE], "reviewer");
    const taken = await takeReview(worktree);
    const unfinished = unfinishedRun(run);
    const refused = unfinished.length > 0 || missing.length === 0 ? unfinished : unreadProblems(missing, (await nodeFs.readText(join(root, RAW_DIR, `${run.runId}.jsonl`))) ?? "");
    const read = refused.length > 0 ? { problems: refused } : taken;
    if (read.findings === undefined) {
      await clearHandoff(worktree, PROOFS_DIR);
      problems = read.problems;
      continue;
    }
    const mutation = await profileMutation(context);
    const replays: Replay[] = [];
    for (const item of read.findings) {
      replays.push(isMutationProof(item.proof.command, mutation) ? { exitCode: 1, timedOut: false, output: "" } : await replayWithOutput(item.proof.command, worktree, root));
    }
    await clearHandoff(worktree, PROOFS_DIR);
    problems = refusedProofs(read.findings, replays);
    if (problems.length > 0) continue;
    const findings = classifyFindings(read.findings, replays, context.criteria, mutation);
    await appendStep(root, { at: clock(), level: config.level, target, step: "review", findings });
    const lines = findings.map((item) => `${item.class} ${item.severity} ${item.title}`);
    return { ok: true, detail: `${String(findings.length)} finding${findings.length === 1 ? "" : "s"}${lines.map((line) => `\n  ${line}`).join("")}` };
  }
  await appendStep(root, { at: clock(), level: config.level, target, step: "defect", kind: "review_failed", problems: problems.map((item) => recorded(item)) });
  return { ok: false, problems };
}
