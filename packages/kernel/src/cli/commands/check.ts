import { realpath } from "node:fs/promises";
import { isAbsolute, join, relative } from "node:path";
import { normalize } from "node:path/posix";
import { advisoryFindings, unreviewedStories } from "../../check/debt.ts";
import { readSteps } from "../../state/steps.ts";
import { checkCoverage, testTitles, type CoverageStory, type TestTitle } from "../../check/coverage.ts";
import { coverageLines, fullCriterionIds } from "../../check/report.ts";
import { parseSpecText } from "../../spec/read.ts";
import { checkStorySource, storyKind } from "../../spec/story.ts";
import { findFactoryRoot } from "../../spec/project.ts";
import { readLoopConfig, readProjectBudget, readTestBudget, testBudget } from "../../story/config.ts";
import { nodeFs } from "../node-fs.ts";
import { impactedTestFiles } from "../../loop/story-tests.ts";
import { EXIT, type Command, type CommandContext } from "../registry.ts";

const USAGE = "usage: fx check coverage [<REQ-nnn> ...] | fx check impacted <file> ... | fx check debt <REQ-nnn>\n";
const IMPACTED_USAGE = "usage: fx check impacted <file> ...\n";

async function testFiles(dir: string): Promise<string[]> {
  const found: string[] = [];
  for (const name of await nodeFs.list(dir)) {
    const path = join(dir, name);
    if (await nodeFs.isDirectory(path)) found.push(...(await testFiles(path)));
    else if (name.endsWith(".test.ts")) found.push(path);
  }
  return found;
}

/** `fx check impacted <file> ...`: the test files that import, directly or not, the given files (REQ-015/S-3). */
async function impacted(context: CommandContext, json: boolean, files: readonly string[]): Promise<number> {
  if (files.length === 0) {
    context.stderr(IMPACTED_USAGE);
    return EXIT.usage;
  }
  const cwd = process.cwd();
  const root = await findFactoryRoot(cwd, nodeFs);
  if (root === undefined) {
    context.stderr(`no .factory folder found in ${cwd} or above\n`);
    return EXIT.usage;
  }
  const realRoot = await realpath(root).catch(() => root);
  const named = files.map((file) => (isAbsolute(file) ? relative(realRoot, file) : normalize(file)));
  const found = new Set<string>();
  for (const component of Object.values(readLoopConfig((await nodeFs.readText(join(root, ".factory", "project.yaml"))) ?? "").components)) {
    for (const path of await impactedTestFiles(component.path, root, named)) found.add(path);
  }
  const sorted = [...found].sort();
  if (json) context.stdout(JSON.stringify({ files: sorted }) + "\n");
  else context.stdout([...sorted, `${String(sorted.length)} impacted test files`].join("\n") + "\n");
  return EXIT.ok;
}

/** `fx check debt <REQ-nnn>`: the advisory findings of the request's latest reviews (REQ-016/S-1). */
async function debt(context: CommandContext, json: boolean, requested: readonly string[]): Promise<number> {
  const [request] = requested;
  if (request === undefined || requested.length > 1) {
    context.stderr("usage: fx check debt <REQ-nnn>\n");
    return EXIT.usage;
  }
  const cwd = process.cwd();
  const root = await findFactoryRoot(cwd, nodeFs);
  if (root === undefined) {
    context.stderr(`no .factory folder found in ${cwd} or above\n`);
    return EXIT.usage;
  }
  const known = (await nodeFs.list(join(root, ".factory", "requests"))).filter((name) => /^REQ-\d+$/.test(name));
  if (!known.includes(request)) {
    context.stderr(`not a request of the project: ${request}\n`);
    return EXIT.usage;
  }
  const steps = await readSteps(root);
  const findings = advisoryFindings(steps, request);
  const stories: { id: string; kind: string }[] = [];
  const storiesDir = join(root, ".factory", "requests", request, "stories");
  for (const name of await nodeFs.list(storiesDir)) {
    const id = /^(S-\d+)\.md$/.exec(name)?.[1];
    if (id === undefined) continue;
    const read = parseSpecText((await nodeFs.readText(join(storiesDir, name))) ?? "");
    stories.push({ id, kind: read.ok ? storyKind(read.file.frontMatter["kind"]) : "code" });
  }
  const unreviewed = unreviewedStories(steps, request, stories);
  if (json) context.stdout(JSON.stringify({ findings, unreviewed }) + "\n");
  else {
    const lines = findings.map((item) => `${item.target} ${item.severity} ${item.title} (${item.criterion ?? item.rule ?? ""})`);
    const missing = unreviewed.map((item) => `${item.target} had no review: ${item.kind === "tests" ? "test-only story" : "no review record yet"}`);
    context.stdout([...lines, ...missing, `${String(findings.length)} advisory findings`].join("\n") + "\n");
  }
  return EXIT.ok;
}

/** `fx check coverage [REQ-nnn ...]`: every AC is named by a test title, within the budget (REQ-008/S-2). */
export const checkCommand: Command = {
  name: "check",
  summary: "Check test coverage of the ACs: check coverage [<REQ-nnn> ...]",
  async run(context) {
    const json = context.json || context.args.includes("--json");
    const [action, ...requested] = context.args.filter((arg) => arg !== "--json");
    if (action === "impacted") return impacted(context, json, requested);
    if (action === "debt") return debt(context, json, requested);
    if (action !== "coverage") {
      context.stderr(USAGE);
      return EXIT.usage;
    }
    const cwd = process.cwd();
    const root = await findFactoryRoot(cwd, nodeFs);
    if (root === undefined) {
      context.stderr(`no .factory folder found in ${cwd} or above\n`);
      return EXIT.usage;
    }
    const requestsDir = join(root, ".factory", "requests");
    const all = (await nodeFs.list(requestsDir)).filter((name) => /^REQ-\d+$/.test(name)).sort();
    const unknown = requested.filter((id) => !all.includes(id));
    if (unknown.length > 0) {
      context.stderr(`not a request of the project: ${unknown.join(", ")}\n`);
      return EXIT.usage;
    }
    const projectText = (await nodeFs.readText(join(root, ".factory", "project.yaml"))) ?? "";
    const projectBudget = readProjectBudget(projectText);
    const stories: CoverageStory[] = [];
    for (const request of requested.length === 0 ? all : requested) {
      const dir = join(requestsDir, request, "stories");
      for (const fileName of (await nodeFs.list(dir)).filter((name) => /^S-\d+\.md$/.test(name)).sort()) {
        const text = (await nodeFs.readText(join(dir, fileName))) ?? "";
        const summary = checkStorySource({ fileName, requestFolder: request, text }).summary;
        if (summary === undefined) continue;
        const parsed = parseSpecText(text);
        const own = readTestBudget(parsed.ok ? parsed.file.frontMatter["test_budget"] : undefined);
        stories.push({
          id: `${request}/${summary.id}`,
          criteria: fullCriterionIds(request, summary.id, summary.criteria.map((criterion) => criterion.number)),
          budget: testBudget(own, projectBudget),
        });
      }
    }
    const titles: TestTitle[] = [];
    for (const component of Object.values(readLoopConfig(projectText).components)) {
      for (const file of await testFiles(join(root, component.path, "test"))) {
        const source = (await nodeFs.readText(file)) ?? "";
        titles.push(...testTitles(source).map((title) => ({ file, title })));
      }
    }
    const summary = {
      problems: checkCoverage({ stories, titles }),
      criteria: stories.reduce((total, story) => total + story.criteria.length, 0),
      tests: titles.length,
    };
    if (json) context.stdout(JSON.stringify(summary) + "\n");
    else context.stdout(coverageLines(summary).join("\n") + "\n");
    return summary.problems.length === 0 ? EXIT.ok : EXIT.problems;
  },
};
