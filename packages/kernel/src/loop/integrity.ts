import { chmod, stat } from "node:fs/promises";
import { join } from "node:path";
import { git, gitOk } from "../git/git.ts";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import { readSteps } from "../state/steps.ts";
import { fingerprintText } from "../gate/fingerprint.ts";
import { compareHostTests, compareTests, digestProblems, redBaseline, testsFingerprint } from "../story/integrity.ts";
import type { TestsRecord } from "../story/steps.ts";
import { hostFolder, isHostTest } from "../story/host-tests.ts";
import { branchProblems } from "../story/land.ts";
import type { StoryContext } from "./story-context.ts";
import { filesUnder, fingerprintFiles } from "./worktree.ts";

/** Whether the worktree is on the story branch, still holding the commits of `before` (FIX-70). Two git calls. */
export async function checkStoryBranch(context: StoryContext, before?: string): Promise<Problem[]> {
  const worktree = context.names.worktree;
  const head = await git(["symbolic-ref", "-q", "HEAD"], worktree);
  const headRef = head.code === 0 && head.stdout.trim() !== "" ? head.stdout.trim() : undefined;
  const ancestor = before === undefined ? undefined : (await git(["merge-base", "--is-ancestor", before, "HEAD"], worktree)).code === 0;
  return branchProblems({ branch: `refs/heads/${context.names.storyBranch}`, headRef, ...(ancestor === undefined ? {} : { ancestor }) });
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
    ...compareHostTests(await headHostFingerprints(context), hostCurrent),
  ];
}

/** Fingerprints of the test files at `commit`, host tests left out; undefined when the commit or one of them cannot be read. */
export async function committedTests(context: StoryContext, commit: string): Promise<Record<string, string> | undefined> {
  const listed = await git(["ls-tree", "-r", "--name-only", "-z", commit, "--", testDir(context)], context.root);
  if (listed.code !== 0) return undefined;
  const fingerprints: Record<string, string> = {};
  for (const path of listed.stdout.split("\0").filter((line) => line !== "" && !isHostTest(line, context.componentPath))) {
    const shown = await git(["show", `${commit}:${path}`], context.root);
    if (shown.code !== 0) return undefined;
    fingerprints[path] = fingerprintText(shown.stdout);
  }
  return fingerprints;
}

function withoutHost(map: Readonly<Record<string, string>>, component: string): Record<string, string> {
  return Object.fromEntries(Object.entries(map).filter(([path]) => !isHostTest(path, component)));
}

/** Fingerprints of the host test files at the story branch's `HEAD`. */
async function headHostFingerprints(context: StoryContext): Promise<Record<string, string>> {
  const worktree = context.names.worktree;
  const listed = await git(["ls-tree", "-r", "--name-only", "-z", "HEAD", "--", hostFolder(context.componentPath)], worktree);
  const fingerprints: Record<string, string> = {};
  for (const path of listed.stdout.split("\0").filter((line) => line !== "")) {
    const shown = await git(["show", `HEAD:${path}`], worktree);
    if (shown.code === 0) fingerprints[path] = fingerprintText(shown.stdout);
  }
  return fingerprints;
}

async function setWritable(context: StoryContext, writable: boolean): Promise<void> {
  const worktree = context.names.worktree;
  for (const path of await filesUnder(worktree, testDir(context))) {
    const full = join(worktree, path);
    const mode = await stat(full).then(
      (info) => info.mode & 0o777,
      () => undefined,
    );
    if (mode !== undefined) await chmod(full, writable ? mode | 0o200 : mode & ~0o222);
  }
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
