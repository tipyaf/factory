import type { AgentInput, AgentResult } from "../engine/engine.ts";
import { git, gitFailure, gitOk } from "../git/git.ts";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import { readSteps } from "../state/steps.ts";
import { fingerprintText } from "../gate/fingerprint.ts";
import { compareHostTests, compareTests, digestProblems, redBaseline, testsFingerprint } from "../story/integrity.ts";
import type { TestsRecord } from "../story/steps.ts";
import { hostFolder, isHostTest } from "../story/host-tests.ts";
import { branchProblems, keptTipProblem, unkeptTipProblem } from "../story/land.ts";
import { keptTagName } from "../story/restart.ts";
import { appendDefect } from "./diagnose.ts";
import { chmodInside } from "./inside.ts";
import type { Clock } from "./start.ts";
import type { StoryContext } from "./story-context.ts";
import { filesUnder, fingerprintFiles, fingerprintLink } from "./worktree.ts";

/** Whether the worktree is on the story branch, still holding the commits of `before` (FIX-70). Two git calls. */
export async function checkStoryBranch(context: StoryContext, before?: string): Promise<Problem[]> {
  const worktree = context.names.worktree;
  const head = await git(["symbolic-ref", "-q", "HEAD"], worktree);
  const headRef = head.code === 0 && head.stdout.trim() !== "" ? head.stdout.trim() : undefined;
  const ancestor = before === undefined ? undefined : (await git(["merge-base", "--is-ancestor", before, "HEAD"], worktree)).code === 0;
  return branchProblems({ branch: `refs/heads/${context.names.storyBranch}`, headRef, ...(ancestor === undefined ? {} : { ancestor }) });
}

/** Tags `tip` when the story branch no longer holds it; returns the problem that names the tag. */
async function keepTip(context: StoryContext, tip: string): Promise<Problem[]> {
  const worktree = context.names.worktree;
  if ((await git(["merge-base", "--is-ancestor", tip, `refs/heads/${context.names.storyBranch}`], worktree)).code === 0) return [];
  const listed = await gitOk(["for-each-ref", "--format=%(refname:lstrip=2) %(objectname)", "refs/tags/backup/"], worktree);
  const tags = new Map(listed.split("\n").map((line): [string, string] => [line.slice(0, line.indexOf(" ")), line.slice(line.indexOf(" ") + 1)]));
  const tag = keptTagName(context.target, tip, tags);
  if (tags.get(tag) === tip) return [keptTipProblem(tag, tip)];
  // `update-ref` reads no tag settings of the user (a signed tag needs a message); "" refuses to move an existing ref.
  const made = await git(["update-ref", `refs/tags/${tag}`, tip, ""], worktree);
  return [made.code === 0 ? keptTipProblem(tag, tip) : unkeptTipProblem(tip, gitFailure(made))];
}

/** Ends a merge the run left pending, keeping its content: it would block the reset, or give the step's commit a parent nobody judged. */
async function endPendingMerge(worktree: string): Promise<void> {
  await gitOk(["merge", "--quit"], worktree);
  const unmerged = (await git(["diff", "--name-only", "--diff-filter=U", "-z"], worktree)).stdout.split("\0").filter((path) => path !== "");
  if (unmerged.length > 0) await gitOk(["--literal-pathspecs", "add", "-A", "-f", "--", ...unmerged], worktree);
}

/**
 * After an agent run in the story worktree, whatever its end: a moved branch ends the step with a `branch_moved` defect;
 * else a pending merge is ended and the commits
 * of the run are undone to `tip`, their content kept.
 */
async function settleRunBranch(context: StoryContext, clock: Clock, tip: string): Promise<Problem[]> {
  const worktree = context.names.worktree;
  const moved = await checkStoryBranch(context, tip);
  if (moved.length > 0) return appendDefect(context, clock, "branch_moved", [...moved, ...(await keepTip(context, tip))]);
  await endPendingMerge(worktree);
  if ((await gitOk(["rev-parse", "HEAD"], worktree)).trim() !== tip) await gitOk(["reset", "--soft", tip], worktree);
  return [];
}

type AgentRunner = (input: AgentInput, delays: readonly number[]) => Promise<AgentResult>;

/** Runs `runner` in the story worktree and settles the branch before anything reads the result; a moved branch is a refused run. */
export async function runOnStoryBranch(context: StoryContext, clock: Clock, runner: AgentRunner, input: AgentInput, delays: readonly number[] = []): Promise<AgentResult> {
  const tip = (await gitOk(["rev-parse", "HEAD"], context.names.worktree)).trim();
  const run = await runner(input, delays);
  const moved = await settleRunBranch(context, clock, tip);
  return moved.length > 0 ? { ok: false, problems: moved } : run;
}

function testDir(context: StoryContext): string {
  return `${context.componentPath}/test`;
}

/** What a red, fix round or ruling record holds of the test files; to call after the step's commit, on a clean worktree. */
export async function testsRecord(context: StoryContext): Promise<TestsRecord> {
  const worktree = context.names.worktree;
  const files = await fingerprintFiles(worktree, await filesUnder(worktree, testDir(context)));
  const commit = (await gitOk(["rev-parse", "HEAD"], worktree)).trim();
  return { fingerprint: testsFingerprint(withoutHost(files, context.componentPath)), commit };
}

/** Compares the files under the component's `test/` folder with those of the red commit (REQ-004/S-4). */
export async function checkIntegrity(context: StoryContext): Promise<Problem[]> {
  const baseline = redBaseline(await readSteps(context.root), context.target);
  if (baseline === undefined) return [problem("RED_MISSING", `${context.target} has no red step record`, 1)];
  if (baseline.kind === "invalid") return [baseline.problem];
  const worktree = context.names.worktree;
  const component = context.componentPath;
  const current = await fingerprintFiles(worktree, await filesUnder(worktree, testDir(context)));
  const hostCurrent = await fingerprintFiles(worktree, await filesUnder(worktree, hostFolder(component)));
  const tests = withoutHost(current, component);
  let testProblems: Problem[];
  if (baseline.kind === "files") testProblems = compareTests(withoutHost(baseline.fingerprints, component), tests);
  else {
    const committed = testsFingerprint(tests) === baseline.tests.fingerprint ? undefined : await committedTests(context, baseline.tests.commit);
    testProblems = digestProblems({ target: context.target, tests: baseline.tests, current: tests, committed });
  }
  return [
    ...testProblems,
    ...compareHostTests((await committedFingerprints(worktree, "HEAD", hostFolder(component), () => true)) ?? {}, hostCurrent),
  ];
}

const LINK_MODE = "120000";

/** The fingerprints `fingerprintFiles` gives for the files of `folder` at `commit`, a link by its own text; undefined when the commit or one of them cannot be read. */
async function committedFingerprints(cwd: string, commit: string, folder: string, keep: (path: string) => boolean): Promise<Record<string, string> | undefined> {
  const listed = await git(["ls-tree", "-r", "-z", commit, "--", folder], cwd);
  if (listed.code !== 0) return undefined;
  const fingerprints: Record<string, string> = {};
  for (const line of listed.stdout.split("\0").filter((entry) => entry !== "")) {
    const path = line.slice(line.indexOf("\t") + 1);
    if (!keep(path)) continue;
    const shown = await git(["show", `${commit}:${path}`], cwd);
    if (shown.code !== 0) return undefined;
    fingerprints[path] = line.startsWith(LINK_MODE) ? fingerprintLink(shown.stdout) : fingerprintText(shown.stdout);
  }
  return fingerprints;
}

/** Fingerprints of the test files at `commit`, host tests left out; undefined when the commit or one of them cannot be read. */
export async function committedTests(context: StoryContext, commit: string): Promise<Record<string, string> | undefined> {
  return committedFingerprints(context.root, commit, testDir(context), (path) => !isHostTest(path, context.componentPath));
}

function withoutHost(map: Readonly<Record<string, string>>, component: string): Record<string, string> {
  return Object.fromEntries(Object.entries(map).filter(([path]) => !isHostTest(path, component)));
}

async function setWritable(context: StoryContext, writable: boolean): Promise<void> {
  const worktree = context.names.worktree;
  await chmodInside(worktree, await filesUnder(worktree, testDir(context)), (mode) => (writable ? mode | 0o200 : mode & ~0o222));
}

/** Makes the test files read-only on disk and gives the developer run's paths. */
export async function protectTests(context: StoryContext): Promise<{ writablePaths: string[]; readOnlyPaths: string[] }> {
  await setWritable(context, false);
  return { writablePaths: [`${context.componentPath}/src/**`], readOnlyPaths: [`${testDir(context)}/**`] };
}

/** Gives the owner write permission back on the test files. */
export async function restoreTests(context: StoryContext): Promise<void> {
  await setWritable(context, true);
}
