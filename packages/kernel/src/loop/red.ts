import { readFile, realpath } from "node:fs/promises";
import { join } from "node:path";
import { nodeFs } from "../cli/node-fs.ts";
import { infraDefect, runAgentWithRetry, usagePause } from "./agent.ts";
import { checkPlaybook } from "../spec/playbook.ts";
import { problem } from "../spec/common.ts";
import { parseSpecText, type Problem } from "../spec/read.ts";
import { appendStep } from "../state/steps.ts";
import { appendDefect } from "./diagnose.ts";
import { DEFAULT_INFRA_DELAYS, readProjectBudget, readTestBudget, resolveAgentSettings, splitPlaybook, testBudget, type AgentSetting } from "../story/config.ts";
import { REFUSED_EXIT, testCheckProblems } from "../story/green.ts";
import { recordMessage } from "../story/adopt.ts";
import { storyBodyFingerprint } from "../story/retry.ts";
import { redCheckPrompt, redPrompt } from "../story/prompts.ts";
import { checkRed, isUnder, onlyTimeouts, parseEslintReport, redLintProblems, relativeImports, type LintMessage } from "../story/red.ts";
import { parseTscOutput, redTypeProblems } from "../story/red-types.ts";
import { redEnvironment } from "../engine/toolchain.ts";
import { redEnvironmentProblems } from "../story/toolchain.ts";
import { commitRecorded } from "./committing.ts";
import { checkIdentity } from "./check-identity.ts";
import { forgetRed, keepRed, type KeptRed } from "./check-memo.ts";
import { unchangedIdentity } from "../story/check-identity.ts";
import { discardInStep, discardLeftovers } from "./discard.ts";
import { readTextInside } from "./inside.ts";
import { runOnStoryBranch, testsRecord } from "./integrity.ts";
import type { Clock, StepOutcome } from "./start.ts";
import type { StoryContext } from "./story-context.ts";
import { namedTestRunners, readStoryRun, runTestChecks, storyTestPaths, storyTestSources } from "./story-tests.ts";
import { makeCommandTempDir, removeCommandTempDir, runSandboxed } from "./sandboxed.ts";
import { changedFiles, filesUnder } from "./worktree.ts";
import { exists, recorded } from "./util.ts";
import { handleQuestion, QUESTION_FILE, readAnswers } from "./question.ts";
import { promptTemplates } from "./prompt-templates.ts";

const ATTEMPTS = 2;

export async function playbook(name: string): Promise<string> {
  return readFile(new URL(`../../playbooks/${name}.md`, import.meta.url), "utf8");
}

export type LoadedPlaybook = { readonly ok: true; readonly body: string; readonly settings: AgentSetting } | { readonly ok: false; readonly problems: readonly Problem[] };

/** Loads and checks a playbook; gives its body and the settings of the run. */
export async function loadPlaybook(name: string, project: AgentSetting | undefined): Promise<LoadedPlaybook> {
  const text = await playbook(name);
  const problems = checkPlaybook({ fileName: `${name}.md`, text });
  if (problems.length > 0) return { ok: false, problems };
  const { header, body } = splitPlaybook(text);
  return { ok: true, body, settings: resolveAgentSettings(header, project) };
}

const LINT_REPORT = "eslint.json";
const LINT_CONFIGS = ["eslint.config.js", "eslint.config.mjs", "eslint.config.cjs", "eslint.config.ts", "eslint.config.mts", "eslint.config.cts"];

/**
 * ESLint on the test files the red changed, when the worktree has an ESLint flat config (hotfix after REQ-008/S-3, S-7):
 * green lints the whole worktree and the developer cannot edit tests, so a lint error in a red test would block the story.
 */
export async function redLint(worktree: string, changed: readonly string[], testDir: string, root: string): Promise<Problem[]> {
  const files = await lintable(worktree, changed.filter((path) => isUnder(path, testDir)));
  const lint = await lintFiles(worktree, files, root);
  if (lint === undefined) return [];
  const { messages } = lint;
  if (messages === undefined) return [problem("RED_LINT", `the linter did not run on the story's tests: ${lint.output.trim().split("\n")[0] ?? ""}`, 1)];
  const missing: string[] = [];
  for (const file of files) {
    const imports = relativeImports(file, (await readTextInside(worktree, file)) ?? "");
    for (const path of imports) {
      if (!(await exists(join(worktree, path)))) {
        missing.push(file);
        break;
      }
    }
  }
  return redLintProblems(messages, testDir, missing);
}

/** The script and type files among `paths` that exist in the worktree. */
export async function lintable(worktree: string, paths: readonly string[]): Promise<string[]> {
  const files: string[] = [];
  for (const path of new Set(paths)) {
    if (/\.[cm]?[jt]sx?$/.test(path) && (await exists(join(worktree, path)))) files.push(path);
  }
  return files;
}

/**
 * ESLint's messages on `files`, relative to the worktree; undefined when there is no file or no ESLint flat config.
 * `messages` is undefined when the linter gave no report; `output` is what it printed. `root` is the story's main
 * checkout, from the story context: the sandbox never takes it from the worktree.
 */
export async function lintFiles(worktree: string, files: readonly string[], root: string): Promise<{ messages?: LintMessage[]; output: string } | undefined> {
  if (files.length === 0) return undefined;
  let configured = false;
  for (const name of LINT_CONFIGS) configured ||= await exists(join(worktree, name));
  if (!configured) return undefined;
  const scratch = await makeCommandTempDir("fx-lint-");
  try {
    const report = join(scratch, LINT_REPORT);
    const run = await runSandboxed("pnpm exec eslint --no-warn-ignored --format json --output-file", [report, ...files], worktree, { root, scratch });
    const messages = parseEslintReport((await readTextInside(scratch, LINT_REPORT)) ?? "", await realpath(worktree));
    return run.code === REFUSED_EXIT || messages === undefined ? { output: run.output } : { messages, output: run.output };
  } finally {
    await removeCommandTempDir(scratch);
  }
}

/**
 * The type check of the component on the test files the red changed, when the component has a `tsconfig.json`: the
 * errors the story's code cannot resolve are the test author's (REQ-015/S-2).
 */
export async function redTypeCheck(context: RedContext, changed: readonly string[], testDir: string): Promise<Problem[]> {
  const worktree = context.names.worktree;
  const config = `${context.componentPath}/tsconfig.json`;
  if (!(await exists(join(worktree, config)))) return [];
  const testFiles = (await lintable(worktree, changed.filter((path) => isUnder(path, testDir)))).filter((path) => /\.[cm]?tsx?$/.test(path));
  if (testFiles.length === 0) return [];
  const extending: string[] = [];
  for (const file of testFiles) {
    const source = (await readTextInside(worktree, file)) ?? "";
    const imports = relativeImports(file, source);
    if (imports.some((path) => context.predictedFiles.includes(path))) extending.push(file);
  }
  const run = await runSandboxed("pnpm exec tsc --noEmit --pretty false -p", [config], worktree, { root: context.root });
  const diagnostics = parseTscOutput(run.output);
  if (run.code === REFUSED_EXIT || (run.code !== 0 && diagnostics.length === 0)) return [problem("RED_TYPECHECK", `the type check did not run on the story's tests: ${run.output.trim().split("\n")[0] ?? ""}`, 1)];
  return redTypeProblems({ diagnostics, testFiles, extending });
}

type RedContext = Pick<StoryContext, "names" | "componentPath" | "predictedFiles" | "root">;

/** The lint and type problems of the test files the red changed: what `redStep` refuses before the red gate, and `fx red-check` shows. */
export async function redPrecheck(context: RedContext): Promise<Problem[]> {
  const testDir = `${context.componentPath}/test`;
  const changed = await changedFiles(context.names.worktree);
  return [...(await redLint(context.names.worktree, changed, testDir, context.root)), ...(await redTypeCheck(context, changed, testDir))];
}

/**
 * The red gate on the worktree as it is (REQ-004/S-3), then the linter on the red's test files. With `observe`, `red`
 * is the test run, when it changed nothing.
 */
export async function redGate(context: StoryContext, budget?: number, observe = false): Promise<{ problems: Problem[]; output: string; red?: KeptRed }> {
  const worktree = context.names.worktree;
  const testDir = `${context.componentPath}/test`;
  const changed = await changedFiles(worktree);
  const sources = await storyTestSources(context, worktree);
  const files = await storyTestPaths(context, worktree);
  const before = observe ? await checkIdentity(context) : undefined;
  const { results, output, refused, unreadable, runs } = await readStoryRun(context, worktree, files);
  if (refused.length > 0) return { problems: refused, output };
  const identity = observe ? unchangedIdentity(before, await checkIdentity(context)) : undefined;
  const checks = await runTestChecks(context, worktree);
  const problems = checkRed({ kind: context.kind, changed, testDir, criteria: context.criteria, sources, results, testRun: { files, unreadable, runs }, predictedFiles: context.predictedFiles, ...(budget === undefined ? {} : { budget }) });
  const all = [...problems, ...(await redLint(worktree, changed, testDir, context.root)), ...(await redTypeCheck(context, changed, testDir)), ...testCheckProblems(checks.results)];
  return { problems: all, output: output + checks.output, ...(identity === undefined ? {} : { red: { identity, files, output } }) };
}

/** The files outside the test folder that the test author of a test-only story may write: the predicted ones that are no source. */
export function redWritableFiles(context: StoryContext): string[] {
  return context.kind === "tests" ? context.predictedFiles.filter((path) => !isUnder(path, `${context.componentPath}/src`)) : [];
}

type AuthorRun = { ok: false; problems: readonly Problem[] } | { ok: true; invalid?: readonly Problem[] };

/** One run of the red's test author and its checks: not `ok` ends the step, `invalid` refuses its question file. */
function testAuthorRun(context: StoryContext, author: Extract<LoadedPlaybook, { ok: true }>) {
  const { root, target, names, config } = context;
  const worktree = names.worktree;
  const writablePaths = [`${context.componentPath}/test/**`, ...redWritableFiles(context), QUESTION_FILE];
  return async (clock: Clock, prompt: string, attempt: number): Promise<AuthorRun> => {
    const run = await runOnStoryBranch(context, clock, runAgentWithRetry, { root, agent: "test-author", playbook: author.body, prompt, workdir: worktree, writablePaths, readOnlyPaths: [], target, step: "red", attempt, stopCheck: { target }, ...author.settings }, config.infraRetryDelays ?? DEFAULT_INFRA_DELAYS);
    if (!run.ok) return { ok: false, problems: run.problems };
    const paused = await usagePause(context, clock, run);
    if (paused.length > 0) return { ok: false, problems: paused };
    const infra = await infraDefect(context, clock, run);
    if (infra.length > 0) return { ok: false, problems: infra };
    const asked = await handleQuestion(context, clock, "test-author");
    if (asked.stop !== undefined) return { ok: false, problems: asked.stop };
    return asked.invalid === undefined ? { ok: true } : { ok: true, invalid: asked.invalid };
  };
}

/** Runs the test author, checks the red gate, commits a good red; one retry, then a defect. */
export async function redStep(context: StoryContext, clock: Clock): Promise<StepOutcome> {
  const { root, target, names, config } = context;
  const worktree = names.worktree;
  if (!(await exists(worktree))) return { ok: false, problems: [{ code: "STORY_NOT_STARTED", message: `${target} has no worktree; run fx story start`, line: 1 }] };
  forgetRed(worktree);
  await discardLeftovers(context, clock);
  const environment = redEnvironmentProblems(await redEnvironment(context));
  if (environment.length > 0) {
    await appendStep(root, { at: clock(), level: config.level, target, step: "environment_refused", problems: environment.map((item) => recorded(item)) });
    return { ok: false, problems: environment };
  }
  const testDir = `${context.componentPath}/test`;
  const rules = await Promise.all(context.rules.map(async (id) => ({ id, text: (await nodeFs.readText(join(root, ".factory", "rules", `${id}.md`))) ?? "" })));
  const helpers = (await filesUnder(worktree, testDir)).filter((path) => !/\.test\.[cm]?[jt]sx?$/.test(path));
  const author = await loadPlaybook("test-author", context.agents["test-author"]);
  if (!author.ok) return { ok: false, problems: [...author.problems] };
  const runners = await namedTestRunners(context);
  const runTestAuthor = testAuthorRun(context, author);
  const parsed = parseSpecText(context.storyText);
  const budget = testBudget(readTestBudget(parsed.ok ? parsed.file.frontMatter["test_budget"] : undefined), readProjectBudget((await nodeFs.readText(join(root, ".factory", "project.yaml"))) ?? ""));
  const answers = await readAnswers(context);
  const writableFiles = redWritableFiles(context);
  let problems: Problem[] = [];
  let output = "";
  let questionProblems: Problem[] = [];
  for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
    if (attempt > 1) await discardInStep(context, clock);
    const prompt = redPrompt({ templates: await promptTemplates(), target, storyPath: context.storyPath, storyText: context.storyText, rules, testDir, helpers, problems, component: context.componentPath, runners, budget, kind: context.kind, writableFiles, questionProblems, answers });
    let asked = await runTestAuthor(clock, prompt, attempt);
    if (!asked.ok) return asked;
    if (asked.invalid === undefined) {
      const precheck = await redPrecheck(context);
      if (precheck.length > 0) {
        await appendStep(root, { at: clock(), level: config.level, target, step: "red_refused", attempt, precheck: true, problems: precheck.map((item) => recorded(item)) });
        const fixPrompt = redCheckPrompt({ templates: await promptTemplates(), target, testDir, problems: precheck, writableFiles });
        asked = await runTestAuthor(clock, fixPrompt, attempt);
        if (!asked.ok) return asked;
      }
    }
    if (asked.invalid !== undefined) {
      problems = [];
      questionProblems = [...asked.invalid];
      output = "";
      continue;
    }
    questionProblems = [];
    let gate = await redGate(context, budget, true);
    if (onlyTimeouts(gate.problems)) gate = await redGate(context, budget, true);
    ({ problems, output } = gate);
    if (problems.length > 0) await appendStep(root, { at: clock(), level: config.level, target, step: "red_refused", attempt, problems: problems.map((item) => recorded(item)) });
    if (problems.length === 0) {
      const story = storyBodyFingerprint(context.storyText);
      await commitRecorded(context, clock, recordMessage(`test(${target}): red`, { story }), { of: "red", story });
      const tests = await testsRecord(context);
      await appendStep(root, { at: clock(), level: config.level, target, step: "red", tests, story });
      if (gate.red !== undefined) keepRed(worktree, gate.red);
      return { ok: true, detail: `red committed after ${String(attempt)} attempt${attempt === 1 ? "" : "s"}` };
    }
  }
  const failed = [...problems, ...questionProblems];
  return { ok: false, problems: await appendDefect(context, clock, "red_failed", failed, output) };
}
