import { mkdtemp, readdir, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { diffInputs, findSecrets, secretProblems } from "../check/secrets.ts";
import { nodeFs } from "../cli/node-fs.ts";
import { runGate } from "../gate/run.ts";
import { branchExists, git, gitOk } from "../git/git.ts";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import { appendRecord, GATES_FILE, parseJsonLines, type GateRecord } from "../state/records.ts";
import { loadSecretRules } from "../state/secret-rules.ts";
import { appendStep, readSteps, STEPS_FILE } from "../state/steps.ts";
import { parseWorktrees } from "../story/restart.ts";
import { hasStep, liveSteps, type StepRecord } from "../story/steps.ts";
import { abandonedTip, appendedRecords, landedMerge, removalCut, stateCommitMissing } from "../story/adopt.ts";
import { reviewClosed } from "../story/review.ts";
import { redBaseline } from "../story/integrity.ts";
import { buildChecklist, checkCommitOrder, roundCommitProblems, stateCommitFiles, supersededRounds, type BuildItem, type StoryCommit } from "../story/land.ts";
import { runChecks } from "./green.ts";
import { checkIntegrity, checkStoryBranch, restoreTests } from "./integrity.ts";
import { writeInside } from "./inside.ts";
import { readContents, scanContents, scannedDiff, writeBlob } from "./state-commit.ts";
import type { Clock, StepOutcome } from "./start.ts";
import type { StoryContext } from "./story-context.ts";
import { exists, isEntry, recorded } from "./util.ts";
import { changedFiles } from "./worktree.ts";

/** Whether the commit belongs to an attempt that a restart put aside, even one cut before it removed the branch. */
export async function isAbandoned(context: StoryContext, sha: string): Promise<boolean> {
  const from = abandonedTip(await readSteps(context.root), context.target);
  return from !== undefined && (await git(["merge-base", "--is-ancestor", sha, from], context.root)).code === 0;
}

/** Commits of the story branch since the integration branch, oldest first, merges left out. */
export async function storyCommits(context: StoryContext): Promise<StoryCommit[]> {
  const { root, names } = context;
  const range = `${names.integrationBranch}..${names.storyBranch}`;
  const shas = (await gitOk(["rev-list", "--reverse", "--no-merges", range], root)).split("\n").filter((sha) => sha !== "");
  const commits: StoryCommit[] = [];
  for (const sha of shas) {
    const subject = await gitOk(["log", "-1", "--format=%s", sha], root);
    const files = (await gitOk(["diff-tree", "--no-commit-id", "--name-only", "-r", sha], root)).split("\n").filter((path) => path !== "");
    commits.push({ sha, subject, files });
  }
  return commits;
}

/** The commit order problems of the story branch (REQ-004/S-6). */
export async function checkStoryCommitOrder(context: StoryContext): Promise<Problem[]> {
  return checkCommitOrder({ target: context.target, testDir: `${context.componentPath}/test`, commits: await storyCommits(context), kind: context.kind, predictedFiles: context.predictedFiles, supersededRounds: supersededRounds(await readSteps(context.root), context.target) });
}

function checklistPath(target: string): string {
  const [request = "", story = ""] = target.split("/");
  return `.factory/requests/${request}/checklists/build-${story}.yaml`;
}

function item(id: string, problems: readonly Problem[]): BuildItem {
  return problems.length === 0 ? { id } : { id, reason: problems.map((entry) => `${entry.code} ${entry.message}`).join("; ") };
}

/** The `review-closed` item: with the review on, covered when it is closed; with it off, covered by the setting that waives it. */
function reviewItem(on: boolean, closed: boolean, target: string): BuildItem {
  if (!on) return { id: "review-closed", anchor: ".factory/project.yaml" };
  return closed ? { id: "review-closed" } : item("review-closed", [problem("REVIEW_OPEN", `${target} has no closed review`, 1)]);
}

/** Runs the checks, writes the `build` checklist and runs the `build` gate; returns its problems. */
async function buildGate(context: StoryContext, clock: Clock, order: readonly Problem[], integrity: readonly Problem[]): Promise<Problem[]> {
  const { root, target, config } = context;
  const checks = await runChecks(context);
  const failed = (name: string): Problem[] => (checks.find((check) => check.name === name)?.ok === true ? [] : [problem("CHECK_FAILED", `${name} fails`, 1)]);
  const steps = await readSteps(root);
  const baseline = redBaseline(steps, target);
  const red = baseline === undefined ? [problem("RED_MISSING", `${target} has no red step record`, 1)] : baseline.kind === "invalid" ? [baseline.problem] : [];
  const items = [
    item("red-gate-passed", red),
    item("tests-intact", integrity),
    item("commit-order", order),
    item("story-tests-green", [...failed("story tests"), ...failed("impacted tests")]),
    item("profile-rules-pass", checks.filter((check) => check.name.startsWith("rule ")).flatMap((check) => failed(check.name))),
    item("no-forbidden-pattern", failed("forbidden patterns")),
    item("sources-classified", failed("source folders")),
    context.kind === "tests" ? { id: "review-closed" } : reviewItem(config.review === true, reviewClosed(steps, target), target),
  ];
  await writeInside(await realpath(root), checklistPath(target), buildChecklist(target, context.storyPath, items));
  const records = parseJsonLines<GateRecord>((await nodeFs.readText(join(root, GATES_FILE))) ?? "");
  const outcome = await runGate({ root, stage: "build", target, fs: nodeFs, records, level: config.level, at: clock() });
  if (outcome.kind === "missing-checklist") return [problem("CHECKLIST_MISSING", `checklist not found: ${outcome.checklist}`, 1)];
  await appendRecord(join(root, GATES_FILE), outcome.record);
  return outcome.record.problems.map((entry) => ({ ...problem(entry.code, entry.message, entry.line), path: entry.path }));
}

/** Merges the story branch into the integration branch without checking it out; the conflicting files on a conflict. */
async function merge(context: StoryContext): Promise<{ ok: true; commit: string } | { ok: false; files: string[] }> {
  const { root, target, names } = context;
  const base = await gitOk(["rev-parse", names.integrationBranch], root);
  const story = await gitOk(["rev-parse", names.storyBranch], root);
  const result = await git(["merge-tree", "--write-tree", "--name-only", "--no-messages", base, story], root);
  const [tree = "", ...files] = result.stdout.split("\n").filter((line) => line !== "");
  if (result.code !== 0) return { ok: false, files: files.length > 0 ? files : [result.stderr.trim()] };
  const commit = await gitOk(["commit-tree", tree, "-p", base, "-p", story, "-m", `land(${target})`], root);
  await gitOk(["update-ref", `refs/heads/${names.integrationBranch}`, commit, base], root);
  return { ok: true, commit };
}

/** Files of the main checkout the state commit may take: the state directory and the target's `build` checklist. */
async function candidateFiles(root: string, target: string): Promise<string[]> {
  const state = await readdir(join(root, ".factory", "state"), { withFileTypes: true }).catch(() => []);
  const records = state.filter((entry) => entry.isFile()).map((entry) => `.factory/state/${entry.name}`);
  const checklist = checklistPath(target);
  return (await exists(join(root, checklist))) ? [...records, checklist] : records;
}

/** The secrets of the story's diff and of the records to commit, with the contents that were scanned. */
async function scanLanding(context: StoryContext): Promise<{ problems: readonly Problem[]; contents: Map<string, Buffer | undefined> }> {
  const { root, target, names } = context;
  const contents = await readContents(root, stateCommitFiles(target, await candidateFiles(root, target)));
  const loaded = await loadSecretRules(root);
  if ("problems" in loaded) return { problems: loaded.problems, contents };
  const records = await scanContents(root, names.integrationBranch, contents, loaded.rules);
  const made = await scannedDiff(root, [`${names.integrationBranch}...${names.storyBranch}`]);
  const story = "problems" in made ? made.problems : secretProblems(findSecrets(diffInputs(made.diff), loaded.rules));
  return { problems: [...records, ...story], contents };
}

/** Commits the state records on top of the merge commit through a temporary index, then moves the integration branch (REQ-006/S-6). */
async function commitState(context: StoryContext, merged: string, contents: ReadonlyMap<string, Buffer | undefined>): Promise<void> {
  const { root, target, names } = context;
  const scratch = await mkdtemp(join(tmpdir(), "fx-index-"));
  try {
    const env = { GIT_INDEX_FILE: join(scratch, "index") };
    await gitOk(["read-tree", merged], root, env);
    for (const [file, content] of contents) {
      if (content === undefined) continue;
      const there = file.endsWith(".jsonl") ? await git(["show", `${merged}:${file}`], root) : undefined;
      const written = there?.code === 0 ? appendedRecords(there.stdout, content.toString("utf8")) : content;
      const blob = await writeBlob(root, scratch, written);
      await gitOk(["update-index", "--add", "--cacheinfo", `100644,${blob},${file}`], root, env);
    }
    const tree = await gitOk(["write-tree"], root, env);
    const commit = await gitOk(["commit-tree", tree, "-p", merged, "-m", `state(${target}): records`], root);
    await gitOk(["update-ref", `refs/heads/${names.integrationBranch}`, commit, merged], root);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

/** Writes `landed` once its merge is made; the record is added to the contents to commit. */
async function recordLanded(context: StoryContext, clock: Clock, contents: Map<string, Buffer | undefined>): Promise<void> {
  const landed: StepRecord = { at: clock(), level: context.config.level, target: context.target, step: "landed" };
  await appendStep(context.root, landed);
  const steps = contents.get(STEPS_FILE) ?? Buffer.alloc(0);
  contents.set(STEPS_FILE, Buffer.concat([steps, Buffer.from(`${JSON.stringify(landed)}\n`)]));
}

async function removeWorktree(context: StoryContext): Promise<void> {
  await restoreTests(context);
  await gitOk(["worktree", "remove", "--force", context.names.worktree], context.root);
}

/** Removes the worktree of a finished landing, also one that an earlier removal left in part. */
async function removeLeftWorktree(context: StoryContext): Promise<void> {
  const { root, names } = context;
  const real = (path: string): Promise<string> => realpath(path).catch(() => path);
  const listed = parseWorktrees(await gitOk(["worktree", "list", "--porcelain"], root));
  const paths = await Promise.all(listed.map((entry) => real(entry.path)));
  const registered = paths.includes(await real(names.worktree));
  if (!removalCut({ registered, dotGit: await isEntry(join(names.worktree, ".git")) })) return removeWorktree(context);
  await rm(names.worktree, { recursive: true, force: true });
  await gitOk(["worktree", "prune"], root);
}

/**
 * Finishes a landing cut after its merge: the `landed` record, the state commit, the worktree. Undefined when nothing
 * was missing. No check runs again (REQ-074/S-1).
 */
export async function finishLanding(context: StoryContext, clock: Clock): Promise<StepOutcome | undefined> {
  const { root, target, names } = context;
  if (!(await branchExists(root, names.storyBranch)) || !(await branchExists(root, names.integrationBranch))) return undefined;
  const storyTip = await gitOk(["rev-parse", `refs/heads/${names.storyBranch}`], root);
  const log = await gitOk(["log", "--merges", "--format=%P%x09%s", `refs/heads/${names.integrationBranch}`], root);
  const merges = log.split("\n").map((line) => {
    const [parents = "", subject = ""] = line.split("\t");
    return { parents: parents.split(" "), subject };
  });
  if (!landedMerge(merges, target, storyTip) || (await isAbandoned(context, storyTip))) return undefined;
  const tip = await gitOk(["rev-parse", `refs/heads/${names.integrationBranch}`], root);
  const shown = await git(["show", `${tip}:${STEPS_FILE}`], root);
  const tipSteps = parseJsonLines<StepRecord>(shown.code === 0 ? shown.stdout : "");
  const recordedHere = hasStep(await readSteps(root), target, "landed");
  // The main checkout may be on a branch that lacks the records the integration tip already holds.
  const recordedLanding = recordedHere || hasStep(liveSteps(tipSteps), target, "landed");
  const missing =
    !recordedLanding ||
    stateCommitMissing({
      target,
      tipSteps,
      checklistAtTip: (await git(["cat-file", "-e", `${tip}:${checklistPath(target)}`], root)).code === 0,
      checklistWritten: await exists(join(root, checklistPath(target))),
    });
  const left = await exists(names.worktree);
  if (!missing && !left) return recordedHere ? undefined : { ok: true, detail: `already landed on ${names.integrationBranch}` };
  if (missing) {
    const scanned = await scanLanding(context);
    if (scanned.problems.length > 0) return { ok: false, problems: [...scanned.problems] };
    if (!recordedLanding) await recordLanded(context, clock, scanned.contents);
    await commitState(context, tip, scanned.contents);
  }
  if (left) await removeLeftWorktree(context);
  return { ok: true, detail: `landing on ${names.integrationBranch} finished` };
}

/** Commit order, integrity, `build` gate, then the merge into the integration branch (REQ-004/S-6). */
export async function landStep(context: StoryContext, clock: Clock): Promise<StepOutcome> {
  const { root, target, names, config } = context;
  const worktree = names.worktree;
  if (!(await exists(worktree))) return { ok: false, problems: [problem("STORY_NOT_STARTED", `${target} has no worktree; run fx story start`, 1)] };
  const uncommitted = await changedFiles(worktree);
  if (uncommitted.length > 0) {
    return { ok: false, problems: [problem("STORY_UNCOMMITTED", `${target} has uncommitted changes: ${uncommitted.join(", ")}`, 1)] };
  }
  const commits = await storyCommits(context);
  const branch = [...(await checkStoryBranch(context)), ...roundCommitProblems(await readSteps(root), target, commits.map((commit) => commit.subject))];
  if (branch.length > 0) return { ok: false, problems: branch };
  const order = await checkStoryCommitOrder(context);
  const integrity = await checkIntegrity(context);
  // After the commit order and the tests, which say more when they fail; before the gate, which would record a pass.
  if (order.length === 0 && integrity.length === 0 && context.kind !== "tests" && !hasStep(await readSteps(root), target, "green")) {
    return { ok: false, problems: [problem("GREEN_MISSING", `${target} has no green step record; run fx story run`, 1)] };
  }
  const gate = await buildGate(context, clock, order, integrity);
  if (gate.length > 0) return { ok: false, problems: [...order, ...integrity, ...gate] };
  const scanned = await scanLanding(context);
  if (scanned.problems.length > 0) return { ok: false, problems: [...scanned.problems] };
  const merged = await merge(context);
  if (!merged.ok) {
    const problems = merged.files.map((file) => ({ ...problem("MERGE_CONFLICT", `${file} conflicts with ${names.integrationBranch}`, 1), path: file }));
    await appendStep(root, { at: clock(), level: config.level, target, step: "defect", kind: "conflict", problems: problems.map((entry) => recorded(entry)) });
    return { ok: false, problems };
  }
  await recordLanded(context, clock, scanned.contents);
  await commitState(context, merged.commit, scanned.contents);
  await removeWorktree(context);
  return { ok: true, detail: `landed on ${names.integrationBranch}` };
}
