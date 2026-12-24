import { lstat, readFile, readlink, realpath } from "node:fs/promises";
import { isAbsolute, join, relative, resolve } from "node:path";
import { normalize } from "node:path/posix";
import { fileURLToPath } from "node:url";
import { SAST_TIME_LIMIT_MS } from "../../check/sast.ts";
import { SAST_RULE_SET } from "../../check/sast-rules.ts";
import { diffInputs, findSecrets, secretProblems, type SecretInput } from "../../check/secrets.ts";
import { oneLine } from "../../check/supply-chain.ts";
import { readAccepted } from "../../loop/accepted.ts";
import { git } from "../../git/git.ts";
import { readScope } from "../../loop/check-scope.ts";
import { scanCommits, scanStaged, type CommitRange, type GitRunner } from "../../loop/email-scan.ts";
import { scannedDiff } from "../../loop/state-commit.ts";
import { runSast, sastLines } from "../../loop/sast.ts";
import { checkAudit, checkSupplyChain } from "../../loop/supply-chain.ts";
import { loadSecretRules } from "../../state/secret-rules.ts";
import type { Problem } from "../../spec/read.ts";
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

const USAGE = "usage: fx check coverage [<REQ-nnn> ...] | fx check impacted <file> ... | fx check debt <REQ-nnn> | fx check secrets [--staged | --stdin | --files [<path> ...]] | fx check supply-chain | fx check audit | fx check sast [--tracked <file>] | fx check emails (--staged | --commits <head> [--without <rev>]... [--without-remote <name>]) | fx check scope --base <commit> [--head <commit>] [--json] | fx check accepted --base <commit> [--head <commit>] [--json]\n";
const SECRETS_USAGE = "usage: fx check secrets [--staged | --stdin | --files [<path> ...]] [--json]\n";
const SAST_USAGE = "usage: fx check sast [--tracked <file>] [--json]\n";
const EMAILS_USAGE = "usage: fx check emails (--staged | --commits <head> [--without <rev>]... [--without-remote <name>]) [--json]\n";
const IMPACTED_USAGE = "usage: fx check impacted <file> ...\n";
const SCOPE_USAGE = "usage: fx check scope --base <commit> [--head <commit>] [--json]\n";
const ACCEPTED_USAGE = "usage: fx check accepted --base <commit> [--head <commit>] [--json]\n";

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

function isMissing(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException).code;
  return code === "ENOENT" || code === "ENOTDIR";
}

/** The whole text of each file, a missing one skipped; throws when one exists and cannot be read. */
async function fileInputs(base: string, paths: readonly string[], linksAsPaths: boolean): Promise<SecretInput[]> {
  const inputs: SecretInput[] = [];
  for (const name of paths) {
    const path = resolve(base, name);
    try {
      const info = linksAsPaths ? await lstat(path) : undefined;
      // A folder among the tracked files is a submodule: it has no text here.
      if (info?.isDirectory() === true) continue;
      const text = info?.isSymbolicLink() === true ? await readlink(path) : await readFile(path, "utf8");
      inputs.push({ name, file: true, line: 1, text });
    } catch (error) {
      if (!isMissing(error)) throw error;
    }
  }
  return inputs;
}

async function standardInput(): Promise<SecretInput[]> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk as Buffer));
  return [{ name: "standard input", file: false, line: 1, text: Buffer.concat(chunks).toString("utf8") }];
}

async function secretInputs(root: string, mode: string | undefined, paths: readonly string[]): Promise<{ inputs: SecretInput[] } | { problems: readonly Problem[] }> {
  if (mode === "--stdin") return { inputs: await standardInput() };
  if (mode === "--files") return { inputs: await fileInputs(process.cwd(), paths, false) };
  if (mode === "--staged") {
    const made = await scannedDiff(root, ["--cached"]);
    return "problems" in made ? made : { inputs: diffInputs(made.diff) };
  }
  const listed = await git(["ls-files", "--deduplicate", "-z"], root);
  if (listed.code !== 0) return { problems: [{ code: "SECRET_SCAN_FAILED", message: `git ls-files ended with code ${String(listed.code)}`, line: 1 }] };
  return { inputs: await fileInputs(root, listed.stdout.split("\0").filter((path) => path !== ""), true) };
}

/** `fx check secrets`: the secrets of the tracked files, the index, some files or standard input (REQ-057/S-1). */
async function secrets(context: CommandContext, json: boolean, args: readonly string[]): Promise<number> {
  const [mode, ...paths] = args;
  const known = mode === undefined || mode === "--staged" || mode === "--stdin" || mode === "--files";
  if (!known || (mode === "--files" ? paths.some((path) => path.startsWith("--")) : paths.length > 0)) {
    context.stderr(SECRETS_USAGE);
    return EXIT.usage;
  }
  const cwd = process.cwd();
  const root = await findFactoryRoot(cwd, nodeFs);
  if (root === undefined) {
    context.stderr(`no .factory folder found in ${cwd} or above\n`);
    return EXIT.usage;
  }
  const report = (problems: readonly object[], inputs: number, lines: readonly string[]): void => {
    context.stdout(json ? JSON.stringify({ problems, inputs }) + "\n" : lines.map((line) => `${line}\n`).join(""));
  };
  const line = (item: Problem, name: string): string => `${name}:${String(item.line)} ${item.code} ${item.message}`;
  const loaded = await loadSecretRules(root);
  if ("problems" in loaded) {
    report(loaded.problems, 0, loaded.problems.map((item) => line(item, item.path ?? "")));
    return EXIT.problems;
  }
  const read = await secretInputs(root, mode, paths);
  if ("problems" in read) {
    report(read.problems, 0, read.problems.map((item) => `${item.code} ${item.message}`));
    return EXIT.usage;
  }
  const findings = findSecrets(read.inputs, loaded.rules);
  const found = secretProblems(findings).map((item, index) => ({ item, finding: findings[index] }));
  const count = read.inputs.length;
  report(
    found.map(({ item, finding }) => ({ ...item, detector: finding?.detector, fingerprint: finding?.fingerprint })),
    count,
    [...found.map(({ item, finding }) => line(item, finding?.name ?? "")), `${String(findings.length)} secrets in ${String(count)} inputs`],
  );
  return findings.length === 0 ? EXIT.ok : EXIT.problems;
}

/** `fx check supply-chain` and `fx check audit`: what the security baseline forbids (REQ-057/S-2). */
async function supply(context: CommandContext, json: boolean, action: "supply-chain" | "audit", args: readonly string[]): Promise<number> {
  if (args.length > 0) {
    context.stderr(`usage: fx check ${action} [--json]\n`);
    return EXIT.usage;
  }
  const cwd = process.cwd();
  const root = await findFactoryRoot(cwd, nodeFs);
  if (root === undefined) {
    context.stderr(`no .factory folder found in ${cwd} or above\n`);
    return EXIT.usage;
  }
  const line = (item: Problem): string => oneLine(`${item.path === undefined ? "" : `${item.path}:${String(item.line)} `}${item.code} ${item.message}`);
  const print = (value: object, lines: readonly string[]): void => {
    context.stdout(json ? JSON.stringify(value) + "\n" : lines.map((text) => `${text}\n`).join(""));
  };
  if (action === "audit") {
    const { problems, excepted } = await checkAudit(root);
    print({ problems, excepted }, [...problems.map(line), ...excepted.map((id) => `excepted ${id}`), `${String(problems.length)} problems`]);
    return problems.length === 0 ? EXIT.ok : EXIT.problems;
  }
  const checked = await checkSupplyChain(root);
  if (!checked.ok) {
    context.stderr(`${checked.message}\n`);
    return EXIT.usage;
  }
  const { problems, files } = checked;
  print({ problems, files }, [...problems.map(line), `${String(problems.length)} problems in ${String(files)} files`]);
  return problems.length === 0 ? EXIT.ok : EXIT.problems;
}

/** `fx check sast`: what the pinned Opengrep finds in the tracked files (REQ-062/S-1). */
async function sastCheck(context: CommandContext, json: boolean, args: readonly string[]): Promise<number> {
  const [option, tracked] = args;
  if (args.length > 0 && !(args.length === 2 && option === "--tracked")) {
    context.stderr(SAST_USAGE);
    return EXIT.usage;
  }
  const cwd = process.cwd();
  const root = await findFactoryRoot(cwd, nodeFs);
  if (root === undefined) {
    context.stderr(`no .factory folder found in ${cwd} or above\n`);
    return EXIT.usage;
  }
  const kernel = (path: string): string => fileURLToPath(new URL(`../../../${path}`, import.meta.url));
  const run = await runSast({
    root,
    ...(tracked === undefined ? {} : { trackedFile: resolve(cwd, tracked) }),
    platform: process.platform,
    arch: process.arch,
    pathVariable: process.env["PATH"] ?? "",
    manifestText: await readFile(kernel("package.json"), "utf8"),
    rulesFile: kernel("sast/rules.yaml"),
    rules: SAST_RULE_SET,
    timeLimitMs: SAST_TIME_LIMIT_MS,
  });
  const line = (item: Problem): string => oneLine(`${item.path === undefined ? "" : `${item.path}:${String(item.line)} `}${item.code} ${item.message}`);
  context.stdout(json ? JSON.stringify(run) + "\n" : sastLines(run, line).map((text) => `${text}\n`).join(""));
  return run.problems.length === 0 ? EXIT.ok : EXIT.problems;
}

/** `--base <commit> [--head <commit>]`, the head being `HEAD` by default; `undefined` for a wrong use. */
function comparedCommits(args: readonly string[]): { base: string; head: string } | undefined {
  let base: string | undefined;
  let head: string | undefined;
  for (let at = 0; at < args.length; at += 2) {
    const [option, value] = [args[at], args[at + 1]];
    if (value !== undefined && option === "--base" && base === undefined) base = value;
    else if (value !== undefined && option === "--head" && head === undefined) head = value;
    else return undefined;
  }
  return base === undefined ? undefined : { base, head: head ?? "HEAD" };
}

/** `fx check scope`: which checks a change needs, by the table of its base commit (REQ-067/S-1). */
async function scopeCommand(context: CommandContext, json: boolean, args: readonly string[]): Promise<number> {
  const compared = comparedCommits(args);
  if (compared === undefined) {
    context.stderr(SCOPE_USAGE);
    return EXIT.usage;
  }
  const cwd = process.cwd();
  const root = await findFactoryRoot(cwd, nodeFs);
  if (root === undefined) {
    context.stderr(`no .factory folder found in ${cwd} or above\n`);
    return EXIT.usage;
  }
  const read = await readScope(root, compared.base, compared.head);
  if ("problems" in read) {
    context.stderr(read.problems.map((item) => `${oneLine(`${item.code} ${item.message}`)}\n`).join(""));
    return EXIT.usage;
  }
  const { scope } = read;
  const lines = [
    `kind ${scope.kind} ${scope.why}`,
    ...(scope.kind === "tested-document" ? scope.tests.map((path) => `test ${path}`) : []),
    ...scope.checks.map((check) => `check ${check.id} ${check.run ? "run" : "not-needed"} ${check.why}`),
    ...scope.problems.map((item) => `${item.path ?? ""}:${String(item.line)} ${item.code} ${item.message}`),
  ];
  context.stdout(json ? JSON.stringify(scope) + "\n" : lines.map((line) => `${oneLine(line)}\n`).join(""));
  return scope.problems.length === 0 ? EXIT.ok : EXIT.problems;
}

/** `fx check accepted`: the accepted findings that grew without a reason (REQ-067/S-2). */
async function acceptedCommand(context: CommandContext, json: boolean, args: readonly string[]): Promise<number> {
  const compared = comparedCommits(args);
  if (compared === undefined) {
    context.stderr(ACCEPTED_USAGE);
    return EXIT.usage;
  }
  const cwd = process.cwd();
  const root = await findFactoryRoot(cwd, nodeFs);
  if (root === undefined) {
    context.stderr(`no .factory folder found in ${cwd} or above\n`);
    return EXIT.usage;
  }
  const read = await readAccepted(root, compared.base, compared.head);
  if ("commits" in read) {
    context.stderr(read.commits.map((item) => `${oneLine(`${item.code} ${item.message}`)}\n`).join(""));
    return EXIT.usage;
  }
  const { problems, starts, lists } = read;
  const lines = [
    ...problems.map((item) => `${item.path ?? ""}:${String(item.line)} ${item.code} ${item.message}`),
    ...starts.map((start) => `start ${start.path} ${String(start.entries)} entries`),
    `${String(problems.length)} problems in ${String(lists)} lists`,
  ];
  context.stdout(json ? JSON.stringify({ problems, starts, lists }) + "\n" : lines.map((line) => `${oneLine(line)}\n`).join(""));
  return problems.length === 0 ? EXIT.ok : EXIT.problems;
}

/** The actions that compare two commits. */
const COMPARE_ACTIONS: ReadonlyMap<string | undefined, typeof scopeCommand> = new Map([
  ["scope", scopeCommand],
  ["accepted", acceptedCommand],
]);

/** The range of `--commits`, or `undefined` for a wrong use. A value may start with `-`: the scan refuses it. */
function commitRange(args: readonly string[]): CommitRange | undefined {
  let head: string | undefined;
  let withoutRemote: string | undefined;
  const without: string[] = [];
  for (let at = 0; at < args.length; at += 2) {
    const [option, value] = [args[at], args[at + 1]];
    if (value === undefined) return undefined;
    if (option === "--commits" && head === undefined) head = value;
    else if (option === "--without") without.push(value);
    else if (option === "--without-remote" && withoutRemote === undefined) withoutRemote = value;
    else return undefined;
  }
  return head === undefined ? undefined : { head, without, ...(withoutRemote === undefined ? {} : { withoutRemote }) };
}

/** `fx check emails`: the refused addresses of the staged change or of the new commits (REQ-065/S-1). */
async function emails(context: CommandContext, json: boolean, args: readonly string[]): Promise<number> {
  const staged = args.length === 1 && args[0] === "--staged";
  const range = staged ? undefined : commitRange(args);
  if (!staged && range === undefined) {
    context.stderr(EMAILS_USAGE);
    return EXIT.usage;
  }
  // A local graft file would hide commits from the walk.
  const runner: GitRunner = (command) => git(command, process.cwd(), { GIT_GRAFT_FILE: "/dev/null" });
  const problems = range === undefined ? await scanStaged(runner) : await scanCommits(runner, range);
  const lines = [...problems.map((item) => oneLine(`${item.code} ${item.message}`)), `${String(problems.length)} problems`];
  context.stdout(json ? JSON.stringify({ problems }) + "\n" : lines.map((line) => `${line}\n`).join(""));
  return problems.length === 0 ? EXIT.ok : EXIT.problems;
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
    if (action === "secrets") return secrets(context, json, requested);
    if (action === "supply-chain" || action === "audit") return supply(context, json, action, requested);
    if (action === "sast") return sastCheck(context, json, requested);
    if (action === "emails") return emails(context, json, requested);
    const compare = COMPARE_ACTIONS.get(action);
    if (compare !== undefined) return compare(context, json, requested);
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
