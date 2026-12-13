import { readFile, rm } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { parse } from "yaml";
import { checkCoverage, testTitles, type CoverageStory, type TestTitle } from "../check/coverage.ts";
import { coverageLines, fullCriterionIds } from "../check/report.ts";
import { nodeFs } from "../cli/node-fs.ts";
import { git, gitOk } from "../git/git.ts";
import { parseSpecText, type Problem } from "../spec/read.ts";
import { checkStorySource } from "../spec/story.ts";
import { appendStep, readSteps } from "../state/steps.ts";
import { readLoopConfig, readProjectBudget, readTestBudget, testBudget, type LoopConfig } from "../story/config.ts";
import { readProfileChecks, ruleCommand } from "../story/green.ts";
import { notLandedProblems, requestCheckRecord, type RequestCheckReport } from "../story/request.ts";
import { requestStories } from "./amend.ts";
import { linkDependencies } from "./start.ts";
import { runCommand } from "./story-tests.ts";
import { filesUnder } from "./worktree.ts";

export interface RequestCheckRun {
  readonly head: string;
  readonly checks: readonly RequestCheckReport[];
}

export type RequestCheckOutcome = { readonly ok: true; readonly run: RequestCheckRun } | { readonly ok: false; readonly problems: readonly Problem[] };

const TEST_FILE = /\.test\.[cm]?[jt]sx?$/;

async function readText(path: string): Promise<string> {
  return (await nodeFs.readText(path)) ?? "";
}

/** One check per runner (`unit tests`, `integration tests`) of each component, on its test files of that kind. */
async function runnerChecks(root: string, worktree: string, config: LoopConfig): Promise<RequestCheckReport[]> {
  const checks: RequestCheckReport[] = [];
  for (const component of Object.values(config.components)) {
    if (component.profile === undefined) continue;
    let runners: Record<string, { command?: unknown }> = {};
    try {
      runners = (parse(await readText(join(root, ".factory", component.profile))) as { runners?: typeof runners } | null)?.runners ?? {};
    } catch {
      runners = {};
    }
    for (const kind of ["unit", "integration"]) {
      const command = runners[kind]?.command;
      if (typeof command !== "string") continue;
      const files = (await filesUnder(worktree, `${component.path}/test/${kind}`)).filter((path) => TEST_FILE.test(path));
      if (files.length === 0) {
        checks.push({ name: `${kind} tests`, ok: true, output: "" });
        continue;
      }
      const run = await runCommand(command.replace("{files}", files.join(" ")), [], worktree);
      checks.push({ name: `${kind} tests`, ok: run.code === 0, output: run.output });
    }
  }
  return checks;
}

/** The profile's test checks, rules and request checks, once per distinct profile. */
async function profileCommandChecks(root: string, worktree: string, config: LoopConfig, changed: readonly string[]): Promise<RequestCheckReport[]> {
  const profiles = new Set(Object.values(config.components).flatMap((component) => (component.profile === undefined ? [] : [component.profile])));
  const checks: RequestCheckReport[] = [];
  for (const profile of profiles) {
    let data: unknown;
    try {
      data = parse(await readText(join(root, ".factory", profile)));
    } catch {
      data = undefined;
    }
    const { rules, testChecks, requestChecks } = readProfileChecks(data);
    const groups = [
      ...testChecks.map((item) => ({ name: `test check ${item.id}`, command: item.check })),
      ...rules.map((item) => ({ name: `rule ${item.id}`, command: ruleCommand(item.check, changed) })),
      ...requestChecks.map((item) => ({ name: `request check ${item.id}`, command: item.check })),
    ];
    for (const group of groups) {
      const run = await runCommand("sh", ["-c", group.command], worktree);
      checks.push({ name: group.name, ok: run.code === 0, output: run.output });
    }
  }
  return checks;
}

/** The AC ↔ test coverage of the request's stories over the worktree's test titles. */
async function coverageCheck(root: string, worktree: string, request: string, config: LoopConfig): Promise<RequestCheckReport> {
  const budget = readProjectBudget(await readText(join(root, ".factory", "project.yaml")));
  const folder = join(root, ".factory", "requests", request, "stories");
  const stories: CoverageStory[] = [];
  for (const fileName of (await nodeFs.list(folder)).filter((name) => /^S-\d+\.md$/.test(name)).sort()) {
    const text = await readText(join(folder, fileName));
    const summary = checkStorySource({ fileName, requestFolder: request, text }).summary;
    if (summary === undefined) continue;
    const parsed = parseSpecText(text);
    const own = readTestBudget(parsed.ok ? parsed.file.frontMatter["test_budget"] : undefined);
    stories.push({
      id: `${request}/${summary.id}`,
      criteria: fullCriterionIds(request, summary.id, summary.criteria.map((criterion) => criterion.number)),
      budget: testBudget(own, budget),
    });
  }
  const titles: TestTitle[] = [];
  for (const component of Object.values(config.components)) {
    for (const file of (await filesUnder(worktree, `${component.path}/test`)).filter((path) => TEST_FILE.test(path))) {
      const source = await readFile(join(worktree, file), "utf8").catch(() => "");
      titles.push(...testTitles(source).map((title) => ({ file, title })));
    }
  }
  const problems = checkCoverage({ stories, titles });
  const criteria = stories.reduce((total, story) => total + story.criteria.length, 0);
  return { name: "coverage", ok: problems.length === 0, output: coverageLines({ problems, criteria, tests: titles.length }).join("\n") };
}

/** Runs the request's checks in a worktree at the integration tip and records the result (REQ-022/S-2). */
export async function checkRequest(root: string, request: string, clock: () => string): Promise<RequestCheckOutcome> {
  const stories = (await requestStories(root, request)).map((story) => story.id);
  const problems = notLandedProblems(request, stories, await readSteps(root));
  if (problems.length > 0) return { ok: false, problems };
  const config = readLoopConfig(await readText(join(root, ".factory", "project.yaml")));
  const branch = `fx/${request}/integration`;
  const head = (await git(["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`], root)).stdout.trim();
  const worktree = join(dirname(root), `${basename(root)}.worktrees`, request);
  await git(["worktree", "remove", "--force", worktree], root);
  await rm(worktree, { recursive: true, force: true });
  await git(["worktree", "prune"], root);
  await gitOk(["worktree", "add", "--quiet", "--detach", worktree, head === "" ? branch : head], root);
  try {
    await linkDependencies(root, worktree);
    const changed = (await gitOk(["diff", "--name-only", `${config.mainBranch}...${branch}`], root)).split("\n").filter((path) => path !== "");
    const checks = [
      ...(await runnerChecks(root, worktree, config)),
      ...(await profileCommandChecks(root, worktree, config, changed)),
      await coverageCheck(root, worktree, request, config),
    ];
    await appendStep(root, requestCheckRecord({ at: clock(), level: config.level, request, head, checks }));
    return { ok: true, run: { head, checks } };
  } finally {
    await git(["worktree", "remove", "--force", worktree], root);
  }
}
