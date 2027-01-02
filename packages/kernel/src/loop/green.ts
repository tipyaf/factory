import { join } from "node:path";
import { classifySources } from "../check/decisions.ts";
import { findForbidden } from "../check/forbidden.ts";
import { gitOk } from "../git/git.ts";
import { nodeFs } from "../cli/node-fs.ts";
import { infraDefect, runAgentWithRetry, usagePause } from "./agent.ts";
import { problem } from "../spec/common.ts";
import { OVERRIDES_FILE, parseJsonLines, type OverrideRecord } from "../state/records.ts";
import { loadSecretRules } from "../state/secret-rules.ts";
import { appendStep, readSteps } from "../state/steps.ts";
import type { SecretRules } from "../check/secrets.ts";
import { failedTestNames } from "../story/failed-tests.ts";
import { DEFAULT_INFRA_DELAYS } from "../story/config.ts";
import { checkProblems, greenPrompt, greenWritablePaths, impactedTestsPass, problemLines, retryNote, ruleCommand, skippedField, skippedOf, skippedTestLines, storyTestsPass, withSkipped, type CheckResult } from "../story/green.ts";
import { lintDispute, planDispute, readDispute, reachDispute, supportTests, type Dispute } from "../story/dispute.ts";
import { isUnder, type LintMessage } from "../story/red.ts";
import { recordMessage } from "../story/adopt.ts";
import { failureText, locateFailures, namesWritable, reach } from "../story/reach.ts";
import { openProofs } from "../story/fix.ts";
import { redBaseline } from "../story/integrity.ts";
import { testRunProblems } from "../story/test-run.ts";
import type { ClassifiedFinding } from "../story/review.ts";
import { appendDefect } from "./diagnose.ts";
import { checkIntegrity, protectTests, runOnStoryBranch } from "./integrity.ts";
import { replayOnReviewedTests } from "./review.ts";
import { lintable, lintFiles, loadPlaybook } from "./red.ts";
import { commitRecorded } from "./committing.ts";
import { checkIdentity } from "./check-identity.ts";
import { forgetChecks, forgetRed, keepChecks, keptRed } from "./check-memo.ts";
import { keptRedOutput, unchangedIdentity } from "../story/check-identity.ts";
import { discardLeftovers } from "./discard.ts";
import { readTextInside, takeHandoff } from "./inside.ts";
import type { Clock, StepOutcome } from "./start.ts";
import type { StoryContext } from "./story-context.ts";
import { componentImports, impactedSelection, namedTestRunners, profileChecks, runStoryTests, storyChangedFiles, storyDiff, storyTestPaths, storyTestSources } from "./story-tests.ts";
import { restoreOutOfScope, takeSnapshot } from "./scope.ts";
import { commitAll } from "./worktree.ts";
import { runSandboxed } from "./sandboxed.ts";
import { exists } from "./util.ts";
import { handleQuestion, QUESTION_FILE, readAnswers } from "./question.ts";
import { promptTemplates } from "./prompt-templates.ts";

const DISPUTE_FILE = ".fx/dispute.yaml";
const MAX_DISPUTES = 2;

/** The secret rules of the checkout; undefined when they cannot be made, and then a refusal names nothing. */
async function namingRules(root: string): Promise<SecretRules | undefined> {
  const loaded = await loadSecretRules(root).catch(() => undefined);
  return loaded === undefined || "problems" in loaded ? undefined : loaded.rules;
}

/**
 * The check of one test run: refused commands and what the run hides fail it; the latter's lines end the output.
 * The skipped impacted tests are named before them.
 */
async function testsCheck(root: string, name: string, passed: boolean, files: readonly string[], run: Awaited<ReturnType<typeof runStoryTests>>, impacted: boolean): Promise<CheckResult> {
  const hidden = testRunProblems({ files, results: run.results, runs: run.runs, impacted });
  const skipped = impacted ? skippedTestLines(run.results) : [];
  const added = [...skipped, ...(hidden.length === 0 ? [] : [problemLines(hidden)])];
  const output = added.length === 0 ? run.output : `${run.output.trimEnd()}\n${added.join("\n")}`;
  const ok = passed && run.refused.length === 0 && hidden.length === 0;
  const problems = [...run.refused, ...hidden];
  const rules = ok ? undefined : await namingRules(root);
  const names = rules === undefined ? [] : failedTestNames({ results: run.results, problems, impacted }, rules);
  return { name, ok, output, problems, ...(skipped.length === 0 ? {} : { skipped }), ...(names.length === 0 ? {} : { names }) };
}

/** `checkWorktree`, keeping the results of a complete pass that changed nothing. */
export async function runChecks(context: StoryContext): Promise<CheckResult[]> {
  const worktree = context.names.worktree;
  forgetChecks(worktree);
  // A check that lists the tracked files sees the same names before the kernel's commit and after it.
  await gitOk(["add", "--all", "--intent-to-add"], worktree);
  const before = await checkIdentity(context);
  const checks = await checkWorktree(context);
  const identity = unchangedIdentity(before, await checkIdentity(context));
  if (identity !== undefined && checks.every((check) => check.ok)) keepChecks(worktree, { checkedAt: new Date().toISOString(), identity, checks });
  return checks;
}

/** Story tests, the profile rules, forbidden patterns and source folders, on the worktree as it is. */
async function checkWorktree(context: StoryContext): Promise<CheckResult[]> {
  const worktree = context.names.worktree;
  const testPaths = await storyTestPaths(context, worktree);
  const tests = await runStoryTests(context, worktree, testPaths);
  const checks: CheckResult[] = [await testsCheck(context.root, "story tests", storyTestsPass(tests.results), testPaths, tests, false)];
  const changed = [...new Set(await storyChangedFiles(context, worktree))].sort();
  const storyPaths = await storyTestPaths(context, worktree);
  const impacted = await impactedSelection(context.componentPath, worktree, changed, storyPaths);
  const impactedRun = await runStoryTests(context, worktree, impacted);
  checks.push(await testsCheck(context.root, "impacted tests", impacted.length === 0 || impactedTestsPass(impactedRun.results), impacted, impactedRun, true));
  const profile = await profileChecks(context);
  for (const rule of profile.rules) {
    const run = await runSandboxed("sh", ["-c", ruleCommand(rule.check, changed)], worktree, { root: context.root });
    checks.push({ name: `rule ${rule.id}`, ok: run.code === 0, output: run.output });
  }
  await gitOk(["add", "--all", "--intent-to-add"], worktree);
  const diff = await storyDiff(context, worktree);
  const forbidden = findForbidden({ diff, patterns: profile.forbidden, testDir: `${context.componentPath}/test` });
  checks.push({ name: "forbidden patterns", ok: forbidden.length === 0, output: problemLines(forbidden) });
  const component = Object.values(context.config.components).find((item) => item.path === context.componentPath);
  const sources = classifySources({ changed, componentPath: context.componentPath, businessLogic: component?.businessLogic ?? [], io: component?.io ?? [] });
  checks.push({ name: "source folders", ok: sources.length === 0, output: problemLines(sources) });
  return checks;
}

/** What differs between the green step and the developer step of the fix round. */
export interface DeveloperOptions {
  readonly step: "green" | "review_fixed";
  readonly subject: string;
  readonly findings?: readonly ClassifiedFinding[];
  /** Findings whose proofs must succeed after the commit, or the commit is taken back and the run counts as failed. */
  readonly proofs?: readonly ClassifiedFinding[];
}

/** The output of the kept red run, when it still holds; the kept run is used at most once. */
async function takeRedOutput(context: StoryContext, testPaths: readonly string[]): Promise<string | undefined> {
  const kept = keptRed(context.names.worktree);
  if (kept === undefined) return undefined;
  forgetRed(context.names.worktree);
  return keptRedOutput(kept, testPaths, await checkIdentity(context));
}

/** Runs the developer until the checks pass, at most `max_green_runs` times (REQ-004/S-5). */
export function greenStep(context: StoryContext, clock: Clock): Promise<StepOutcome> {
  return developerStep(context, clock, { step: "green", subject: `feat(${context.target}): green` });
}

/** The paths the developer of a story may write, its two handoff files included. */
export function developerWritablePaths(context: StoryContext): string[] {
  return [...greenWritablePaths(context.componentPath, context.predictedFiles), DISPUTE_FILE, QUESTION_FILE];
}

/** The developer loop shared by the green step and the fix round (REQ-011/S-4). */
export async function developerStep(context: StoryContext, clock: Clock, options: DeveloperOptions): Promise<StepOutcome> {
  const { root, target, names, config } = context;
  const worktree = names.worktree;
  if (!(await exists(worktree))) return { ok: false, problems: [problem("STORY_NOT_STARTED", `${target} has no worktree; run fx story start`, 1)] };
  const baseline = redBaseline(await readSteps(root), target);
  if (baseline === undefined) {
    return { ok: false, problems: [problem("RED_MISSING", `${target} has no red step record; run fx story red`, 1)] };
  }
  if (baseline.kind === "invalid") return { ok: false, problems: [baseline.problem] };
  await discardLeftovers(context, clock);
  const srcDir = `${context.componentPath}/src`;
  const testDir = `${context.componentPath}/test`;
  const rules = await Promise.all(context.rules.map(async (id) => ({ id, text: (await nodeFs.readText(join(root, ".factory", "rules", `${id}.md`))) ?? "" })));
  const developer = await loadPlaybook("developer", context.agents["developer"]);
  if (!developer.ok) return { ok: false, problems: [...developer.problems] };
  const testPaths = await storyTestPaths(context, worktree);
  let failingTests = options.step === "green" ? await takeRedOutput(context, testPaths) : undefined;
  if (failingTests === undefined) {
    const failing = await runStoryTests(context, worktree, testPaths);
    if (failing.refused.length > 0) return { ok: false, problems: failing.refused };
    failingTests = failing.output;
  }
  const paths = { ...(await protectTests(context)), writablePaths: developerWritablePaths(context) };
  const runners = await namedTestRunners(context);
  const steps = await readSteps(root);
  const retry = retryNote(steps, parseJsonLines<OverrideRecord>((await nodeFs.readText(join(root, OVERRIDES_FILE))) ?? ""), target);
  const latest = steps.findLast((record) => record.target === target && (record.step === "dispute" || record.step === "ruling"));
  const ruling = latest?.step === "ruling" && latest.n !== undefined && latest.verdict !== undefined ? { n: latest.n, verdict: latest.verdict, reason: latest.reason ?? "" } : undefined;
  const answers = await readAnswers(context);
  let failures: CheckResult[] = [];
  for (let attempt = 1; attempt <= config.maxGreenRuns; attempt += 1) {
    const prompt = greenPrompt({ templates: await promptTemplates(), target, storyPath: context.storyPath, storyText: context.storyText, rules, srcDir, testDir, predictedFiles: context.predictedFiles, failingTests, failures, answers, component: context.componentPath, runners, ...(options.findings === undefined ? {} : { findings: options.findings }), ...(ruling === undefined ? {} : { ruling }), ...(retry === undefined ? {} : { retry }) });
    const before = await takeSnapshot(worktree);
    const run = await runOnStoryBranch(context, clock, runAgentWithRetry, { root, agent: "developer", playbook: developer.body, prompt, workdir: worktree, ...paths, target, step: options.step, attempt, ...developer.settings }, config.infraRetryDelays ?? DEFAULT_INFRA_DELAYS);
    if (!run.ok) return { ok: false, problems: run.problems };
    const paused = await usagePause(context, clock, run);
    if (paused.length > 0) return { ok: false, problems: paused };
    const infra = await infraDefect(context, clock, run);
    if (infra.length > 0) return { ok: false, problems: infra };
    const tampering = await checkIntegrity(context);
    if (tampering.length > 0) {
      return { ok: false, problems: await appendDefect(context, clock, "test_tampering", tampering) };
    }
    const outside = await restoreOutOfScope(context, clock, before, paths.writablePaths, "developer");
    const asked = await handleQuestion(context, clock, "developer");
    if (asked.stop !== undefined) return { ok: false, problems: asked.stop };
    const disputed = await handleDispute(context, clock);
    if (disputed.outcome !== undefined) return disputed.outcome;
    const checks = await runChecks(context);
    const skipped = skippedOf(checks);
    failures = [
      ...(outside.length === 0 ? [] : [{ name: "writable paths", ok: false, output: outside.map((path) => `${path} is outside the writable paths and was restored`).join("\n") }]),
      ...(asked.invalid === undefined ? [] : [{ name: "question file", ok: false, output: problemLines(asked.invalid) }]),
      ...(disputed.failures ?? []),
      ...checks.filter((check) => !check.ok),
    ];
    let sourceLinted = false;
    if (options.step === "green" && asked.invalid === undefined && disputed.failures === undefined) {
      const automatic = await lintDisputeOf(context, failures, paths.writablePaths);
      if (automatic === "developer") sourceLinted = true;
      else if (automatic !== undefined) return openDisputeStep(context, clock, automatic);
    }
    const stopped = sourceLinted || disputed.failures !== undefined ? undefined : await reachStop(context, clock, failures, paths.writablePaths);
    if (stopped !== undefined) return stopped;
    if (failures.length === 0) {
      if (options.step === "green") await commitRecorded(context, clock, recordMessage(options.subject, {}), { of: "green", ...skippedField(skipped) });
      else await commitAll(worktree, options.subject);
      const replays = options.proofs === undefined ? [] : await replayOnReviewedTests(options.proofs, context);
      const open = options.proofs === undefined ? [] : openProofs(options.proofs, replays);
      if (open.length > 0) {
        await gitOk(["reset", "--soft", "HEAD~1"], worktree);
        const lines = (options.proofs ?? []).flatMap((item, index) => {
          const still = openProofs([item], replays.slice(index, index + 1));
          const output = replays[index]?.output ?? "";
          return still.length === 0 ? [] : [problemLines(still), ...(output === "" ? [] : [output])];
        });
        failures = [{ name: "review proofs", ok: false, output: lines.join("\n") }];
        continue;
      }
      await appendStep(root, { at: clock(), level: config.level, target, step: options.step, ...skippedField(skipped) });
      const committed = `${options.step === "green" ? "green" : "fix"} committed after ${String(attempt)} run${attempt === 1 ? "" : "s"}`;
      return { ok: true, detail: withSkipped(committed, skipped) };
    }
  }
  const problems = checkProblems(failures);
  return { ok: false, problems: await appendDefect(context, clock, "stuck", problems, failures.map((check) => `${check.name}\n${check.output}`).join("\n")) };
}

/** Reads and deletes `.fx/dispute.yaml`: an outcome when the story stops, failures when the file is invalid (REQ-009/S-4). */
async function handleDispute(context: StoryContext, clock: Clock): Promise<{ outcome?: StepOutcome; failures?: CheckResult[] }> {
  const text = await takeHandoff(context.names.worktree, DISPUTE_FILE);
  if (text === undefined) return {};
  const read = readDispute(text);
  if (read.dispute === undefined) return { failures: [{ name: "dispute file", ok: false, output: problemLines(read.problems) }] };
  return { outcome: await openDisputeStep(context, clock, read.dispute) };
}

/** Records the dispute and discards the developer's changes, or opens a `dispute_limit` defect (REQ-009/S-4). */
async function openDisputeStep(context: StoryContext, clock: Clock, dispute: Dispute): Promise<StepOutcome> {
  const { root, target, config } = context;
  const plan = planDispute(await readSteps(root), target, MAX_DISPUTES);
  if (plan.action === "limit") {
    const limit = [problem("DISPUTE_LIMIT", `${target} has reached ${String(MAX_DISPUTES)} disputes; criterion ${dispute.criterion}: ${dispute.claim}`, 1)];
    return { ok: false, problems: await appendDefect(context, clock, "dispute_limit", limit) };
  }
  await appendStep(root, { at: clock(), level: config.level, target, step: "dispute", n: plan.n, ...dispute });
  await discardLeftovers(context, clock);
  const open = problem("DISPUTE_OPEN", `dispute ${String(plan.n)} is open; run fx story arbitrate ${target}`, 1);
  return { ok: false, problems: [open] };
}

/** The test file of each support file of the story, by path, and the text of those test files (REQ-064/S-2). */
async function storySupport(context: StoryContext, worktree: string): Promise<{ supportOf: Record<string, string>; supportSources: Record<string, string> }> {
  const changed: string[] = [];
  for (const path of await storyChangedFiles(context, worktree)) if (await exists(join(worktree, path))) changed.push(path);
  const supportOf = supportTests({
    componentPath: context.componentPath,
    changed,
    storyTests: await storyTestPaths(context, worktree),
    imports: await componentImports(context.componentPath, worktree),
  });
  const supportSources: Record<string, string> = {};
  for (const path of new Set(Object.values(supportOf))) supportSources[path] = (await readTextInside(worktree, path)) ?? "";
  return { supportOf, supportSources };
}

/** The linter's messages on the source files the story changed; undefined when the linter gave no report. */
async function lintSources(context: StoryContext, worktree: string): Promise<readonly LintMessage[] | undefined> {
  const changed = (await storyChangedFiles(context, worktree)).filter((path) => !isUnder(path, `${context.componentPath}/test`));
  const sources = await lintable(worktree, changed);
  return sources.length === 0 ? [] : (await lintFiles(worktree, sources, context.root))?.messages;
}

/**
 * The dispute the factory opens itself when only the linter on the story's tests fails (hotfix during REQ-013/S-2):
 * lints the story's test and support files and the changed source files with the code in place. Undefined when the linter is not
 * configured or does not run, or when `lintDispute` keeps the problem with the developer; "developer" when a failed check
 * names a place the developer may write, or when the linter finds errors in the code too: a fault there, such as a type
 * that is not declared, may be all the linter sees in the tests. Its warnings there hold nothing back (REQ-064/S-2); the
 * claim names them, since the arbiter learns of them in no other way.
 */
async function lintDisputeOf(context: StoryContext, failures: readonly CheckResult[], writable: readonly string[]): Promise<Dispute | "developer" | undefined> {
  if (failures.length === 0 || !failures.every((check) => check.name.startsWith("rule "))) return undefined;
  const worktree = context.names.worktree;
  if (namesWritable(failures.map((check) => check.output), worktree, writable)) return "developer";
  const testDir = `${context.componentPath}/test`;
  const support = await storySupport(context, worktree);
  const testFiles = [...(await storyTestPaths(context, worktree)), ...Object.keys(support.supportOf)];
  const testLint = (await lintFiles(worktree, await lintable(worktree, testFiles), context.root))?.messages;
  if (testLint === undefined || testLint.length === 0) return undefined;
  const inSources = await lintSources(context, worktree);
  if (inSources === undefined) return undefined;
  const sourceLint = inSources.filter((item) => item.severity === "error");
  if (sourceLint.length > 0) return "developer";
  return lintDispute({
    target: context.target,
    testDir,
    failures,
    testLint,
    sourceLint,
    inSources,
    sources: await storyTestSources(context, worktree),
    ...support,
    records: await readSteps(context.root),
    max: MAX_DISPUTES,
  });
}

/** Ends the step at once when the failed checks lie only out of the developer's reach (REQ-015/S-5). */
async function reachStop(context: StoryContext, clock: Clock, failures: readonly CheckResult[], writable: readonly string[]): Promise<StepOutcome | undefined> {
  const worktreeRoot = context.names.worktree;
  const withPlaces = failures.map((check) => ({ check, places: check.name.startsWith("rule ") ? locateFailures(check.output, worktreeRoot) : [] }));
  const storyTests = await storyTestPaths(context, worktreeRoot);
  const support = await storySupport(context, worktreeRoot);
  const decision = reach({ failures: withPlaces.map((item) => ({ name: item.check.name, places: item.places })), writable, testDir: `${context.componentPath}/test`, storyTests: [...storyTests, ...Object.keys(support.supportOf)] });
  if (decision === "continue") return undefined;
  if (decision === "dispute") {
    const evidence: Record<string, string> = {};
    const places = withPlaces.flatMap((item) => item.places);
    for (const item of withPlaces) {
      for (const place of item.places) {
        const line = failureText(item.check.output, worktreeRoot, place);
        if (line !== undefined) evidence[`${place.file}:${String(place.line)}`] = line;
      }
    }
    const dispute = reachDispute({
      target: context.target,
      name: withPlaces[0]?.check.name ?? "",
      places,
      sources: await storyTestSources(context, worktreeRoot),
      ...support,
      evidence,
      inSources: (await lintSources(context, worktreeRoot)) ?? [],
      records: await readSteps(context.root),
      max: MAX_DISPUTES,
    });
    if (dispute !== undefined) return openDisputeStep(context, clock, dispute);
  }
  const problems = withPlaces.map((item) =>
    problem("CHECK_OUT_OF_REACH", `${item.check.name} fails out of the developer's reach: ${item.places.map((place) => `${place.file}:${String(place.line)}`).join(", ")}`, 1),
  );
  return { ok: false, problems: await appendDefect(context, clock, "stuck", problems, failures.map((check) => `${check.name}\n${check.output}`).join("\n")) };
}
