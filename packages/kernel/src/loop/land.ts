import { mkdtemp, readdir, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { diffInputs, findSecrets, secretProblems } from "../check/secrets.ts";
import { nodeFs } from "../cli/node-fs.ts";
import { runGate } from "../gate/run.ts";
import { branchExists, git, gitFailure, gitOk } from "../git/git.ts";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import { appendRecord, GATES_FILE, parseJsonLines, type GateRecord } from "../state/records.ts";
import { loadSecretRules } from "../state/secret-rules.ts";
import { appendStep, readSteps, STEPS_FILE } from "../state/steps.ts";
import { parseWorktrees } from "../story/restart.ts";
import { hasStep, liveSteps, type StepRecord } from "../story/steps.ts";
import { abandonedTip, appendedRecords, landedMerge, outsideLoopProblems, removalCut, stateCommitMissing } from "../story/adopt.ts";
import { reviewClosed } from "../story/review.ts";
import { redBaseline } from "../story/integrity.ts";
import { buildChecklist, checkCommitOrder, checkedTipProblems, landDefectKind, roundCommitProblems, stateCommitFiles, supersededRounds, type BuildItem, type LandRefusal, type StoryCommit } from "../story/land.ts";
import { appendDefect } from "./diagnose.ts";
import { runChecks } from "./green.ts";
import { checkIdentity } from "./check-identity.ts";
import { keptChecks } from "./check-memo.ts";
import { checkReuse } from "../story/check-identity.ts";
import { keepAndDiscard, keptText, withCopy } from "./discard.ts";
import { checkIntegrity, checkStoryBranch, restoreTests } from "./integrity.ts";
import { writeInside } from "./inside.ts";
import { readContents, scanContents, scannedDiff, writeBlob } from "./state-commit.ts";
import type { Clock, StepOutcome } from "./start.ts";
import type { StoryContext } from "./story-context.ts";
import { judgedCommits, maskedSubject, pathProblems, storyRange } from "./story-paths.ts";
import { exists, isEntry, recorded } from "./util.ts";
import { changedFiles } from "./worktree.ts";

/** Whether the commit belongs to an attempt that a restart put aside, even one cut before it removed the branch. */
export async function isAbandoned(context: StoryContext, sha: string): Promise<boolean> {
  const from = abandonedTip(await readSteps(context.root), context.target);
  return from !== undefined && (await git(["merge-base", "--is-ancestor", sha, from], context.root)).code === 0;
}

/** Commits of the story branch that the integration and main branches lack, oldest first, merges left out. */
export async function storyCommits(context: StoryContext, tip = `refs/heads/${context.names.storyBranch}`): Promise<StoryCommit[]> {
  const { root } = context;
  const shas = (await gitOk(["rev-list", "--reverse", "--no-merges", ...(await storyRange(context, tip))], root)).split("\n").filter((sha) => sha !== "");
  const commits: StoryCommit[] = [];
  for (const sha of shas) {
    const subject = maskedSubject(await gitOk(["log", "-1", "--format=%s", sha], root));
    const files = (await gitOk(["diff-tree", "--no-commit-id", "--name-only", "-r", "-z", sha], root)).split("\0").filter((path) => path !== "");
    commits.push({ sha, subject, files });
  }
  return commits;
}

/** The commit order problems of the story branch (REQ-004/S-6). */
export async function checkStoryCommitOrder(context: StoryContext, tip?: string): Promise<Problem[]> {
  return checkCommitOrder({ target: context.target, testDir: `${context.componentPath}/test`, commits: await storyCommits(context, tip), kind: context.kind, predictedFiles: context.predictedFiles, supersededRounds: supersededRounds(await readSteps(context.root), context.target) });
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

/** Takes the kept checks of an unchanged content or else runs them, writes the `build` checklist and runs the `build` gate; returns its problems and whether a check failed. */
async function buildGate(context: StoryContext, clock: Clock, order: readonly Problem[], integrity: readonly Problem[]): Promise<{ problems: Problem[]; checkFailed: boolean }> {
  const { root, target, config } = context;
  const kept = keptChecks(context.names.worktree);
  const reuse = checkReuse(kept, await checkIdentity(context));
  const checks = reuse.reused && kept !== undefined ? kept.checks : await runChecks(context);
  const failed = (name: string): Problem[] => {
    const check = checks.find((entry) => entry.name === name);
    if (check?.ok === true) return [];
    const named = check?.names === undefined ? "" : `: ${check.names.join(", ")}`;
    return [problem("CHECK_FAILED", `${name} fails${named}`, 1)];
  };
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
  const checkFailed = checks.some((check) => !check.ok);
  if (outcome.kind === "missing-checklist") return { problems: [problem("CHECKLIST_MISSING", `checklist not found: ${outcome.checklist}`, 1)], checkFailed };
  await appendRecord(join(root, GATES_FILE), { ...outcome.record, reuse });
  return { problems: outcome.record.problems.map((entry) => ({ ...problem(entry.code, entry.message, entry.line), path: entry.path })), checkFailed };
}

/** Merges the story branch into the integration branch without checking it out; the conflicting files on a conflict. */
async function merge(context: StoryContext, story: string): Promise<{ ok: true; commit: string } | { ok: false; files: string[] }> {
  const { root, target, names } = context;
  const base = await gitOk(["rev-parse", `refs/heads/${names.integrationBranch}`], root);
  const result = await git(["merge-tree", "--write-tree", "--name-only", "--no-messages", base, story], root);
  const [tree = "", ...files] = result.stdout.split("\n").filter((line) => line !== "");
  if (result.code !== 0) return { ok: false, files: files.length > 0 ? files : [gitFailure(result)] };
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

/** The secrets of the story's diff up to `tip` and of the records to commit, with the contents that were scanned. */
async function scanLanding(context: StoryContext, tip: string): Promise<{ problems: readonly Problem[]; secretInStory: boolean; contents: Map<string, Buffer | undefined> }> {
  const { root, target, names } = context;
  const contents = await readContents(root, stateCommitFiles(target, await candidateFiles(root, target)));
  const loaded = await loadSecretRules(root);
  if ("problems" in loaded) return { problems: loaded.problems, secretInStory: false, contents };
  const records = await scanContents(root, `refs/heads/${names.integrationBranch}`, contents, loaded.rules);
  const made = await scannedDiff(root, [`refs/heads/${names.integrationBranch}...${tip}`]);
  const story = "problems" in made ? made.problems : secretProblems(findSecrets(diffInputs(made.diff), loaded.rules));
  return { problems: [...records, ...story], secretInStory: story.some((entry) => entry.code === "SECRET_FOUND"), contents };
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

/**
 * Removes the worktree and ends the landing. A file that a person changed or added there since the checks is copied on a
 * local ref first, which `detail` names; when it cannot be copied, the worktree stays and the next run tries again.
 */
async function removeWorktree(context: StoryContext, clock: Clock, detail: string): Promise<StepOutcome> {
  await restoreTests(context);
  const discarded = await keepAndDiscard(context, clock(), "start", { removed: true });
  await withCopy(() => discarded?.kept, () => gitOk(["worktree", "remove", "--force", context.names.worktree], context.root));
  return { ok: true, detail: discarded === undefined ? detail : `${detail}; ${keptText(discarded)}` };
}

/** Removes the worktree of a finished landing, also one that an earlier removal left in part: git reads nothing there any more, so no copy is made. */
async function removeLeftWorktree(context: StoryContext, clock: Clock, detail: string): Promise<StepOutcome> {
  const { root, names } = context;
  const real = (path: string): Promise<string> => realpath(path).catch(() => path);
  const listed = parseWorktrees(await gitOk(["worktree", "list", "--porcelain"], root));
  const paths = await Promise.all(listed.map((entry) => real(entry.path)));
  const registered = paths.includes(await real(names.worktree));
  if (!removalCut({ registered, dotGit: await isEntry(join(names.worktree, ".git")) })) return removeWorktree(context, clock, detail);
  await rm(names.worktree, { recursive: true, force: true });
  await gitOk(["worktree", "prune"], root);
  return { ok: true, detail };
}

/**
 * Finishes a landing cut after its merge: the `landed` record, the state commit, the worktree. No check runs again
 * (REQ-074/S-1). An outcome ends the run of the story; undefined lets it go on.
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
    const scanned = await scanLanding(context, storyTip);
    if (scanned.problems.length > 0) return { ok: false, problems: [...scanned.problems] };
    if (!recordedLanding) await recordLanded(context, clock, scanned.contents);
    await commitState(context, tip, scanned.contents);
  }
  const detail = `landing on ${names.integrationBranch} finished`;
  return left ? removeLeftWorktree(context, clock, detail) : { ok: true, detail };
}

/** A refused landing, with the defect that lets `fx story restart` run when the refusal is one that records it. */
async function refusedLanding(context: StoryContext, clock: Clock, problems: readonly Problem[], refusal: LandRefusal): Promise<StepOutcome> {
  const kind = landDefectKind(refusal);
  return { ok: false, problems: kind === undefined ? [...problems] : await appendDefect(context, clock, kind, problems) };
}

async function movedSinceChecked(context: StoryContext, checked: string): Promise<Problem[]> {
  const { root, names } = context;
  // Empty when the branch is gone.
  const branchTip = (await git(["rev-parse", "--verify", "--quiet", `refs/heads/${names.storyBranch}`], root)).stdout.trim();
  const head = await gitOk(["rev-parse", "HEAD"], names.worktree);
  return checkedTipProblems({ storyBranch: names.storyBranch, checked, branchTip, head });
}

/** Commit order, integrity, paths of the commits, `build` gate, then the merge into the integration branch (REQ-004/S-6). */
export async function landStep(context: StoryContext, clock: Clock): Promise<StepOutcome> {
  const { root, target, names, config } = context;
  const worktree = names.worktree;
  if (!(await exists(worktree))) return { ok: false, problems: [problem("STORY_NOT_STARTED", `${target} has no worktree; run fx story start`, 1)] };
  const uncommitted = await changedFiles(worktree);
  if (uncommitted.length > 0) {
    return { ok: false, problems: [problem("STORY_UNCOMMITTED", `${target} has uncommitted changes: ${uncommitted.join(", ")}`, 1)] };
  }
  const checkedOut = await checkStoryBranch(context);
  // With the branch gone, the worktree is on another HEAD and there are no commits to read.
  if (!(await branchExists(root, names.storyBranch))) return refusedLanding(context, clock, checkedOut, { branch: checkedOut });
  const commits = await storyCommits(context);
  const branch = [...checkedOut, ...roundCommitProblems(await readSteps(root), target, commits.map((commit) => commit.subject))];
  if (branch.length > 0) return refusedLanding(context, clock, branch, { branch });
  // Read once: what is judged is what is merged.
  const tip = await gitOk(["rev-parse", `refs/heads/${names.storyBranch}`], root);
  const order = await checkStoryCommitOrder(context, tip);
  const integrity = await checkIntegrity(context);
  const judged = await judgedCommits(context, await storyRange(context, tip));
  const paths = pathProblems(context, judged);
  if (paths.length > 0) return refusedLanding(context, clock, [...paths, ...order, ...integrity], { branch: paths, order, integrity });
  // After the commit order and the tests, which say more when they fail; before the gate, which would record a pass.
  if (order.length === 0 && integrity.length === 0 && context.kind !== "tests" && !hasStep(await readSteps(root), target, "green")) {
    return { ok: false, problems: [problem("GREEN_MISSING", `${target} has no green step record; run fx story run`, 1)] };
  }
  const gate = await buildGate(context, clock, order, integrity);
  if (gate.problems.length > 0) {
    const outsideLoop = gate.checkFailed ? outsideLoopProblems(judged, target) : [];
    return refusedLanding(context, clock, [...order, ...integrity, ...gate.problems, ...outsideLoop], { order, integrity, outsideLoop });
  }
  const scanned = await scanLanding(context, tip);
  if (scanned.problems.length > 0) {
    const outsideLoop = scanned.secretInStory ? outsideLoopProblems(judged, target) : [];
    return refusedLanding(context, clock, [...scanned.problems, ...outsideLoop], { outsideLoop });
  }
  const left = await movedSinceChecked(context, tip);
  if (left.length > 0) return refusedLanding(context, clock, left, { branch: left });
  const merged = await merge(context, tip);
  if (!merged.ok) {
    const problems = merged.files.map((file) => ({ ...problem("MERGE_CONFLICT", `${file} conflicts with ${names.integrationBranch}`, 1), path: file }));
    await appendStep(root, { at: clock(), level: config.level, target, step: "defect", kind: "conflict", problems: problems.map((entry) => recorded(entry)) });
    return { ok: false, problems };
  }
  await recordLanded(context, clock, scanned.contents);
  await commitState(context, merged.commit, scanned.contents);
  return removeWorktree(context, clock, `landed on ${names.integrationBranch}`);
}
