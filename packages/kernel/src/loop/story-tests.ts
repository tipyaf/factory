import { realpath } from "node:fs/promises";
import { join, relative } from "node:path";
import { parse } from "yaml";
import { nodeFs } from "../cli/node-fs.ts";
import { git } from "../git/git.ts";
import { BINARY_FILES, diffText, plainDiff, TEXT_FILES } from "../git/text-diff.ts";
import type { Problem } from "../spec/read.ts";
import { readProfileChecks, REFUSED_EXIT, testRunRefused, type ProfileChecks } from "../story/green.ts";
import { readMutationSetting, type MutationSetting } from "../story/review.ts";
import { isHostTest } from "../story/host-tests.ts";
import { impactedTests } from "../story/impacted.ts";
import { relativeImports, storyTestFiles, type TestFileResult } from "../story/red.ts";
import { readTestReport } from "../story/test-report.ts";
import { withoutCoverageSetting, type RunnerRun } from "../story/test-run.ts";
import { entryInside, readTextsInside } from "./inside.ts";
import type { StoryContext } from "./story-context.ts";
import { makeCommandTempDir, removeCommandTempDir, runSandboxed, spawnCommand, type CommandResult } from "./sandboxed.ts";
import { isEntry } from "./util.ts";
import { changedFiles, filesUnder } from "./worktree.ts";

export type { CommandResult };

/** Runs a command line split on spaces, without a shell, with the kernel's own environment and no sandbox. */
export function runCommand(line: string, extraArgs: readonly string[], cwd: string): Promise<CommandResult> {
  const [command = "", ...args] = line.split(/\s+/).filter((part) => part !== "");
  return spawnCommand(command, [...args, ...extraArgs], cwd);
}

/** Named test runners of the story's component, from its stack profile; `{files}` stands for the test files. */
export async function namedTestRunners(context: StoryContext): Promise<{ name: string; command: string }[]> {
  const component = Object.values(context.config.components).find((item) => item.path === context.componentPath);
  if (component?.profile === undefined) return [];
  const text = (await nodeFs.readText(join(context.root, ".factory", component.profile))) ?? "";
  const runners = (parse(text) as { runners?: Record<string, { command?: unknown }> } | null)?.runners ?? {};
  const found: { name: string; command: string }[] = [];
  for (const name of ["unit", "integration"]) {
    const command = runners[name]?.command;
    if (typeof command === "string") found.push({ name, command });
  }
  return found;
}

/** The checkable rules and forbidden patterns of the story's component stack profile. */
export async function profileChecks(context: StoryContext): Promise<ProfileChecks> {
  const component = Object.values(context.config.components).find((item) => item.path === context.componentPath);
  if (component?.profile === undefined) return { rules: [], forbidden: [], testChecks: [], requestChecks: [], install: undefined };
  const text = (await nodeFs.readText(join(context.root, ".factory", component.profile))) ?? "";
  try {
    return readProfileChecks(parse(text));
  } catch {
    return { rules: [], forbidden: [], testChecks: [], requestChecks: [], install: undefined };
  }
}

/** Runs the profile's test checks with `sh -c` in the worktree; one result per check, in profile order. */
export async function runTestChecks(context: StoryContext, worktree: string): Promise<{ results: { id: string; code: number; output: string }[]; output: string }> {
  const results: { id: string; code: number; output: string }[] = [];
  let output = "";
  for (const { id, check } of (await profileChecks(context)).testChecks) {
    const run = await runSandboxed("sh", ["-c", check], worktree, { root: context.root });
    results.push({ id, code: run.code, output: run.output });
    output += run.output;
  }
  return { results, output };
}

/** The `mutation` setting of the story's component stack profile, when it has one. */
export async function profileMutation(context: StoryContext): Promise<MutationSetting | undefined> {
  const component = Object.values(context.config.components).find((item) => item.path === context.componentPath);
  if (component?.profile === undefined) return undefined;
  const text = (await nodeFs.readText(join(context.root, ".factory", component.profile))) ?? "";
  try {
    return readMutationSetting((parse(text) as { mutation?: unknown } | null)?.mutation);
  } catch {
    return undefined;
  }
}

/** Test files of the component that name the story, relative to the worktree, with their text. */
export async function storyTestSources(context: StoryContext, worktree: string): Promise<Record<string, string>> {
  const sources: Record<string, string> = {};
  const paths = (await filesUnder(worktree, `${context.componentPath}/test`)).filter((path) => /\.test\.[cm]?[jt]sx?$/.test(path));
  for (const [path, text] of await readTextsInside(worktree, paths)) {
    if (text.includes(`${context.target}/AC-`)) sources[path] = text;
  }
  return sources;
}

/** Files the story changed since its integration branch, committed or not. */
export async function storyChangedFiles(context: StoryContext, worktree: string): Promise<string[]> {
  const committed = (await git(["diff", "--name-only", "-z", `refs/heads/${context.names.integrationBranch}...HEAD`], worktree)).stdout;
  return [...committed.split("\0").filter((path) => path !== ""), ...(await changedFiles(worktree))];
}

/**
 * What the story changed: the worktree against the merge base with its integration branch, committed or not. Nothing the
 * story writes takes a file out of it; an image or another file of `BINARY_FILES` is named, without its bytes.
 */
export async function storyDiff(context: StoryContext, worktree: string): Promise<string> {
  const integration = `refs/heads/${context.names.integrationBranch}`;
  const base = await git(["merge-base", "HEAD", integration], worktree);
  const sha = base.stdout.trim();
  const from = base.code === 0 && sha !== "" ? sha : integration;
  const read = async (options: readonly string[], files: readonly string[]): Promise<string> =>
    diffText(await git(plainDiff(from, [...options, "--find-renames", from, "--", ...files]), worktree));
  return (await read(["--text"], TEXT_FILES)) + (await read([], BINARY_FILES));
}

/**
 * Test files the story runs: those naming the story and the test files it changed, when they still exist on the disk:
 * git lists a deleted file until the commit, and a file that is gone can give no result. A link to nothing is not gone (REQ-064/S-1).
 */
export async function storyTestPaths(context: StoryContext, worktree: string): Promise<string[]> {
  const testDir = `${context.componentPath}/test`;
  const naming = Object.keys(await storyTestSources(context, worktree));
  const changed = await storyChangedFiles(context, worktree);
  const paths: string[] = [];
  for (const path of storyTestFiles({ naming, changed, testDir })) {
    if (!isHostTest(path, context.componentPath) && (await isEntry(join(worktree, path)))) paths.push(path);
  }
  return paths;
}

/**
 * Runs the given test files with every runner and returns one result per file; `output` is the runners' text.
 * A refused runner gives a problem in `refused` and no result: its report is not read. A runner whose report
 * cannot be read or has a wrong shape is named in `unreadable`; a runner that wrote no report only gives no result.
 * `runs` holds each other runner with its exit code, its text and the files its report names (REQ-064/S-1).
 */
export async function readStoryRun(
  context: StoryContext,
  worktree: string,
  files: readonly string[],
): Promise<{ results: TestFileResult[]; output: string; refused: Problem[]; unreadable: string[]; runs: RunnerRun[] }> {
  const results: TestFileResult[] = [];
  let output = "";
  const refused: Problem[] = [];
  const unreadable: string[] = [];
  const runs: RunnerRun[] = [];
  if (files.length === 0) return { results, output, refused, unreadable, runs };
  const real = await realpath(worktree);
  const scratch = await makeCommandTempDir("fx-tests-");
  try {
    for (const [index, { name, command: line }] of (await namedTestRunners(context)).entries()) {
      const reportName = `report-${String(index)}.json`;
      const report = join(scratch, reportName);
      const command = withoutCoverageSetting(line).replace("{files}", files.join(" "));
      const run = await runSandboxed(command, ["--reporter=default", "--reporter=json", `--outputFile.json=${report}`, "--coverage.enabled=false"], worktree, { root: context.root, scratch });
      output += run.output;
      if (run.code === REFUSED_EXIT) {
        refused.push(testRunRefused(name, run.output));
        continue;
      }
      const written = await entryInside(scratch, reportName);
      const text = written.kind === "file" ? written.bytes.toString("utf8") : written.kind === "absent" ? "{}" : undefined;
      const parsed = text === undefined ? undefined : readTestReport(text);
      if (parsed === undefined) {
        unreadable.push(name);
        continue;
      }
      runs.push({ name, code: run.code, output: run.output, files: parsed.testResults?.map((file) => relative(real, file.name)) });
      for (const file of parsed.testResults ?? []) {
        const path = relative(real, file.name);
        const tests = (file.assertionResults ?? []).map((test) => ({ title: test.title ?? test.fullName ?? "", status: test.status }));
        const message = file.message ?? "";
        const hidden = file.status === "failed" && tests.length > 0 && !tests.some((test) => test.status === "failed");
        if (hidden) results.push({ file: path, fileError: message === "" ? "no message in the report" : message, tests });
        else results.push(tests.length === 0 && file.status === "failed" && message !== "" ? { file: path, loadError: message, tests } : { file: path, tests });
      }
    }
  } finally {
    await removeCommandTempDir(scratch);
    await removeCommandTempDir(join(worktree, ".vitest"));
  }
  return { results, output, refused, unreadable, runs };
}

/** `readStoryRun` for the steps that cannot go on without every report. */
export async function runStoryTests(
  context: StoryContext,
  worktree: string,
  files: readonly string[],
): Promise<{ results: TestFileResult[]; output: string; refused: Problem[]; runs: RunnerRun[] }> {
  const { results, output, refused, unreadable, runs } = await readStoryRun(context, worktree, files);
  if (unreadable.length > 0) throw new Error(`the report of the test command cannot be read: ${unreadable.join(", ")}`);
  return { results, output, refused, runs };
}

/** Imports of every `.ts` file under the component's `src/` and `test/` folders, by worktree path. */
export async function componentImports(componentPath: string, worktree: string): Promise<Record<string, string[]>> {
  const imports: Record<string, string[]> = {};
  for (const folder of ["src", "test"]) {
    const paths = (await filesUnder(worktree, `${componentPath}/${folder}`)).filter((path) => path.endsWith(".ts"));
    for (const [path, text] of await readTextsInside(worktree, paths)) imports[path] = relativeImports(path, text);
  }
  return imports;
}

/** Test files of the component that import, directly or not, one of the given files. */
export async function impactedTestFiles(componentPath: string, worktree: string, changed: readonly string[]): Promise<string[]> {
  const imports = await componentImports(componentPath, worktree);
  const testFiles = Object.keys(imports).filter((path) => path.startsWith(`${componentPath}/test/`) && path.endsWith(".test.ts"));
  return impactedTests({ imports, changed, testFiles });
}

/** The impacted tests the checks run: those that are neither story tests nor host tests. */
export async function impactedSelection(componentPath: string, worktree: string, changed: readonly string[], storyPaths: readonly string[]): Promise<string[]> {
  return (await impactedTestFiles(componentPath, worktree, changed)).filter((path) => !storyPaths.includes(path) && !isHostTest(path, componentPath));
}
