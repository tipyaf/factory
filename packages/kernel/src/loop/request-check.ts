import { lstat, mkdir, realpath, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { runGate } from "../gate/run.ts";
import { checkCoverage, testTitles, type CoverageStory, type TestTitle } from "../check/coverage.ts";
import { coverageLines, fullCriterionIds } from "../check/report.ts";
import { nodeFs } from "../cli/node-fs.ts";
import { git, gitOk } from "../git/git.ts";
import { MachineTurnError, takeMachineTurn, type MachineTurn } from "../state/machine-turn.ts";
import { parseSpecText, type Problem } from "../spec/read.ts";
import { checkStorySource } from "../spec/story.ts";
import { appendRecord, GATES_FILE, parseJsonLines, type GateRecord } from "../state/records.ts";
import { appendStep, readSteps } from "../state/steps.ts";
import { readLoopConfig, readProjectBudget, readTestBudget, testBudget, type LoopConfig } from "../story/config.ts";
import { readProfileChecks, ruleCommand } from "../story/green.ts";
import { acceptanceChecklist, attributeFailures, notLandedProblems, requestCheckRecord, type Attribution, type FailedTest, type RequestCheckReport } from "../story/request.ts";
import { requestStories } from "./amend.ts";
import { commitStateRecords, type StateCommitOutcome } from "./state-commit.ts";
import { excludeDependencyFolders, linkDependencies } from "./start.ts";
import { installFailure, installStore } from "../story/sandbox.ts";
import { inBox } from "./box-host.ts";
import { entryInside, readTextInside, readTextsInside, removeInside, writeInside } from "./inside.ts";
import { makeCommandTempDir, removeCommandTempDir, runSandboxed, spawnCommand } from "./sandboxed.ts";
import { isHostTest } from "../story/host-tests.ts";
import { filesUnder } from "./worktree.ts";

export interface RequestCheckRun {
  readonly head: string;
  readonly checks: readonly RequestCheckReport[];
  readonly attribution: Attribution;
  readonly acceptance: "pass" | "fail";
  /** The commit of the records on the integration branch (REQ-034/S-1). */
  readonly state: StateCommitOutcome;
}

export type RequestCheckOutcome = { readonly ok: true; readonly run: RequestCheckRun } | { readonly ok: false; readonly problems: readonly Problem[] };

interface JsonReport {
  readonly testResults?: readonly { readonly name: string; readonly status?: string; readonly assertionResults?: readonly { readonly title?: string; readonly fullName?: string; readonly status: string }[] }[];
}

/** The failing tests of a runner's JSON report, the file `report` of `scratch`, by path relative to the worktree. */
async function failedTests(scratch: string, report: string, worktree: string): Promise<FailedTest[]> {
  const text = (await readTextInside(scratch, report)) ?? "{}";
  let parsed: JsonReport;
  try {
    parsed = JSON.parse(text) as JsonReport;
  } catch {
    parsed = {};
  }
  const real = await realpath(worktree);
  return (parsed.testResults ?? []).flatMap((file) => {
    const path = relative(real, file.name);
    const tests = file.assertionResults ?? [];
    const failed = tests.filter((test) => test.status === "failed");
    // A file that failed without a failing test (a hook threw, or it did not load) fails its skipped tests, or itself.
    const lost = failed.length > 0 || file.status !== "failed" ? failed : tests.filter((test) => test.status === "skipped");
    if (lost.length === 0 && failed.length === 0 && file.status === "failed" && tests.length === 0) return [{ file: path, title: path }];
    return lost.map((test) => ({ file: path, title: test.title ?? test.fullName ?? "" }));
  });
}

const TEST_FILE = /\.test\.[cm]?[jt]sx?$/;

async function readText(path: string): Promise<string> {
  return (await nodeFs.readText(path)) ?? "";
}

/** One check per runner (`unit tests`, `integration tests`) of each component, on its test files of that kind. */
async function runnerChecks(root: string, worktree: string, config: LoopConfig, scratch: string): Promise<{ checks: RequestCheckReport[]; failed: FailedTest[] }> {
  const checks: RequestCheckReport[] = [];
  const failed: FailedTest[] = [];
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
      const files = (await filesUnder(worktree, `${component.path}/test/${kind}`)).filter((path) => TEST_FILE.test(path) && !isHostTest(path, component.path));
      if (files.length === 0) {
        checks.push({ name: `${kind} tests`, ok: true, output: "" });
        continue;
      }
      const report = `report-${String(checks.length)}.json`;
      const run = await runSandboxed(command.replace("{files}", files.join(" ")), ["--reporter=default", "--reporter=json", `--outputFile.json=${join(scratch, report)}`], worktree, { root, scratch });
      checks.push({ name: `${kind} tests`, ok: run.code === 0, output: run.output });
      failed.push(...(await failedTests(scratch, report, worktree)));
    }
  }
  return { checks, failed };
}

const TRACKED = "{tracked}";

const shellWord = (text: string): string => `'${text.replaceAll("'", `'\\''`)}'`;

/** Runs a request check that asks for `{tracked}`, with a list of the tracked files that no check before it could write (REQ-062/S-1). */
async function trackedCommand(root: string, worktree: string, command: string): Promise<{ code: number; output: string }> {
  // git rejects when a check before this one left the worktree unsafe to run it in: that fails this check only.
  const refused = (error: Error) => ({ code: 1, stdout: "", stderr: error.message });
  // Attributes come from HEAD: a new `.gitattributes` could otherwise hide a change from the diff.
  const diff = await git(["--attr-source=HEAD", "diff", "--quiet", "HEAD"], worktree).catch(refused);
  if (diff.code === 1 && diff.stderr === "") return { code: 1, output: "TRACKED_FILES_CHANGED: a check before this one changed a tracked file of the worktree; the command was not run" };
  const listed = diff.code === 0 ? await git(["ls-files", "--deduplicate", "-z"], worktree).catch(refused) : diff;
  if (listed.code !== 0) return { code: listed.code, output: `TRACKED_LIST_FAILED: git ended with code ${String(listed.code)}; the command was not run\n${listed.stderr.trim()}` };
  const folder = await makeCommandTempDir("fx-tracked-");
  try {
    const list = join(folder, "tracked");
    await writeFile(list, listed.stdout);
    return await runSandboxed("sh", ["-c", command.replaceAll(TRACKED, () => shellWord(list))], worktree, { root, readable: [folder] });
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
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
      ...requestChecks.map((item) => ({ name: `request check ${item.id}`, command: item.check, listed: item.check.includes(TRACKED) })),
    ];
    for (const group of groups) {
      const run = "listed" in group && group.listed ? await trackedCommand(root, worktree, group.command) : await runSandboxed("sh", ["-c", group.command], worktree, { root });
      checks.push({ name: group.name, ok: run.code === 0, output: run.output });
    }
  }
  return checks;
}

/** The user's `pnpm` store, asked in the main checkout outside the sandbox, as the install's extra paths and variable; none without a usable store. */
async function storeOptions(root: string): Promise<{ readable?: string[]; writable?: string[]; env?: Record<string, string> }> {
  const asked = await spawnCommand("pnpm", ["store", "path"], root);
  if (asked.code !== 0) return {};
  const printed = asked.output.trim();
  const store = installStore({ home: await realpath(homedir()).catch(() => homedir()), printed, real: await realpath(printed).catch(() => printed) });
  if (store === undefined) return {};
  const projects = join(store, "projects");
  const linked = await lstat(projects).then((stat) => stat.isSymbolicLink(), () => false);
  return { readable: [store], ...(linked ? {} : { writable: [projects] }), env: { npm_config_store_dir: store } };
}

type StoreOptions = { readable?: string[]; writable?: string[]; env?: Record<string, string> };

export interface InstallPorts {
  readonly inBox: () => Promise<boolean>;
  readonly run: typeof runSandboxed;
  readonly store: (root: string) => Promise<StoreOptions>;
  readonly home: string;
}

const BOX_INSTALL_ENTRY = fileURLToPath(new URL("../cli/box-install-main.ts", import.meta.url));

/** The store layout folder of the `pnpm` major the box installs (`box/versions.env`). A new major needs it changed: until then the check fails closed. */
const PNPM_STORE_LAYOUT = "v10";

/** The box's own loop store, made 0700 when missing; `undefined` when it is a link, not a folder, or not the user's. */
async function boxLoopStore(home: string): Promise<{ store: string; options: StoreOptions } | undefined> {
  const parent = join(home, ".local", "share", "factory-box");
  const store = join(parent, "loop-store");
  await mkdir(dirname(parent), { recursive: true }).catch(() => undefined);
  // Each folder of the fixed path is made when missing and must be the user's own folder, not a link.
  // pnpm keeps a store given as `<dir>` in `<dir>/<layout>` and registers each project in its `projects` folder.
  const versioned = join(store, PNPM_STORE_LAYOUT);
  const projects = join(versioned, "projects");
  for (const folder of [parent, store, versioned, projects]) {
    await mkdir(folder, { mode: 0o700 }).catch(() => undefined);
    const stat = await lstat(folder).catch(() => undefined);
    if (stat === undefined || stat.isSymbolicLink() || !stat.isDirectory() || stat.uid !== process.getuid?.()) return undefined;
  }
  return { store, options: { readable: [store], writable: [projects], env: { npm_config_store_dir: store } } };
}

/** One `install` check per distinct install command of the components' profiles (REQ-023/S-1). */
export async function installChecks(
  root: string,
  worktree: string,
  config: LoopConfig,
  ports: InstallPorts = { inBox, run: runSandboxed, store: storeOptions, home: homedir() },
): Promise<RequestCheckReport[]> {
  const profiles = new Set(Object.values(config.components).flatMap((component) => (component.profile === undefined ? [] : [component.profile])));
  const commands = new Set<string>();
  for (const profile of profiles) {
    let data: unknown;
    try {
      data = parse(await readText(join(root, ".factory", profile)));
    } catch {
      data = undefined;
    }
    const { install } = readProfileChecks(data);
    if (install !== undefined) commands.add(install);
  }
  const checks: RequestCheckReport[] = [];
  // A link to the main checkout's dependencies, committed by mistake, would stand in the install's way.
  if (commands.size > 0) {
    for (const folder of ["", ...(await nodeFs.list(join(worktree, "packages")))]) {
      const target = folder === "" ? "node_modules" : `packages/${folder}/node_modules`;
      if ((await entryInside(worktree, target)).kind === "link") await removeInside(worktree, target);
    }
  }
  const box = await ports.inBox();
  for (const command of commands) {
    let options: StoreOptions;
    if (box) {
      const loop = await boxLoopStore(ports.home);
      if (loop === undefined) {
        checks.push({ name: "install", ok: false, output: "BOX_LOOP_STORE_UNSAFE: the box's loop store is a link, not a folder or not yours; nothing was installed" });
        continue;
      }
      options = loop.options;
    } else {
      options = await ports.store(root);
    }
    const run = await ports.run("sh", ["-c", command], worktree, { root, ...options });
    const needed = run.code === 0 ? null : installFailure(run.output, worktree, options.env?.["npm_config_store_dir"] ?? "an unknown store", box ? BOX_INSTALL_ENTRY : undefined);
    checks.push({ name: "install", ok: run.code === 0, output: needed === null ? run.output : `${needed}\n${run.output}` });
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
    const files = (await filesUnder(worktree, `${component.path}/test`)).filter((path) => TEST_FILE.test(path));
    for (const [file, source] of await readTextsInside(worktree, files)) {
      titles.push(...testTitles(source).map((title) => ({ file, title })));
    }
  }
  const problems = checkCoverage({ stories, titles });
  const criteria = stories.reduce((total, story) => total + story.criteria.length, 0);
  return { name: "coverage", ok: problems.length === 0, output: coverageLines({ problems, criteria, tests: titles.length }).join("\n") };
}

/** Writes the `acceptance` checklist and records the `acceptance` gate; `pass` or `fail`. */
async function acceptanceGate(root: string, request: string, checks: readonly RequestCheckReport[], complete: boolean, level: string, clock: () => string): Promise<"pass" | "fail"> {
  await writeInside(await realpath(root), `.factory/requests/${request}/checklists/acceptance.yaml`, acceptanceChecklist({ request, checks, complete }));
  const records = parseJsonLines<GateRecord>((await nodeFs.readText(join(root, GATES_FILE))) ?? "");
  const outcome = await runGate({ root, stage: "acceptance", target: request, fs: nodeFs, records, level, at: clock() });
  if (outcome.kind === "missing-checklist") return "fail";
  await appendRecord(join(root, GATES_FILE), outcome.record);
  return outcome.record.result === "pass" ? "pass" : "fail";
}

async function commitRecords(root: string, request: string, head: string, checks: readonly RequestCheckReport[]): Promise<StateCommitOutcome> {
  const result = checks.every((check) => check.ok) ? "pass" : "fail";
  return commitStateRecords(root, request, `state(${request}): request check ${result} at ${head.slice(0, 7)}`);
}

/** The integration branch of `request` with its tip, `""` without that branch. */
export async function integrationTip(root: string, request: string): Promise<{ branch: string; head: string }> {
  const branch = `fx/${request}/integration`;
  const head = (await git(["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`], root)).stdout.trim();
  return { branch, head };
}

/** Runs the request's checks in a worktree at the integration tip and records the result (REQ-022/S-2). */
export async function checkRequest(root: string, request: string, clock: () => string): Promise<RequestCheckOutcome> {
  const stories = (await requestStories(root, request)).map((story) => story.id);
  const problems = notLandedProblems(request, stories, await readSteps(root));
  if (problems.length > 0) return { ok: false, problems };
  // Wide checks take turns on the machine (REQ-086/S-1). The head is read after the wait.
  let turn: MachineTurn | undefined;
  try {
    turn = await takeMachineTurn({ home: homedir(), checkout: root, command: `fx request check ${request}`, env: process.env, print: (line) => void process.stderr.write(`${line}\n`) });
  } catch (error) {
    if (!(error instanceof MachineTurnError)) throw error;
    return { ok: false, problems: [{ code: "MACHINE_TURN", message: error.message, line: 1 }] };
  }
  try {
    return await checkWithTurn(root, request, stories, turn, clock);
  } finally {
    await turn?.release();
  }
}

/**
 * `checkRequest` once it has the turn, which it frees after the last check, before the acceptance gate. A check of the
 * same request that waited makes its worktree at the same path: this one removes its own before it frees the turn.
 */
async function checkWithTurn(root: string, request: string, stories: readonly string[], turn: MachineTurn | undefined, clock: () => string): Promise<RequestCheckOutcome> {
  const config = readLoopConfig(await readText(join(root, ".factory", "project.yaml")));
  const { branch, head } = await integrationTip(root, request);
  const worktree = join(dirname(root), `${basename(root)}.worktrees`, request);
  await git(["worktree", "remove", "--force", worktree], root);
  await rm(worktree, { recursive: true, force: true });
  await git(["worktree", "prune"], root);
  await gitOk(["worktree", "add", "--quiet", "--detach", worktree, head === "" ? branch : head], root);
  let removed = false;
  const removeWorktree = async () => {
    if (removed) return;
    removed = true;
    await removeCommandTempDir(join(worktree, ".vitest"));
    await git(["worktree", "remove", "--force", worktree], root);
  };
  try {
    const installs = await installChecks(root, worktree, config);
    if (installs.length === 0) await linkDependencies(root, worktree);
    else await excludeDependencyFolders(root);
    const changed = (await gitOk(["diff", "--name-only", "-z", `${config.mainBranch}...${branch}`], root)).split("\0").filter((path) => path !== "");
    if (installs.some((check) => !check.ok)) {
      const attribution = attributeFailures({ request, stories: stories.map((id) => `${request}/${id}`), failed: [] });
      await removeWorktree();
      await turn?.release();
      await appendStep(root, requestCheckRecord({ at: clock(), level: config.level, request, head, checks: installs, attribution, platform: process.platform }));
      const acceptance = await acceptanceGate(root, request, installs, false, config.level, clock);
      return { ok: true, run: { head, checks: installs, attribution, acceptance, state: await commitRecords(root, request, head, installs) } };
    }
    const scratch = await makeCommandTempDir("fx-request-");
    try {
      // Read before any check runs: what a check leaves in the worktree can neither change the titles nor stop git.
      const coverage = await coverageCheck(root, worktree, request, config);
      const runners = await runnerChecks(root, worktree, config, scratch);
      const checks = [
        ...installs,
        ...runners.checks,
        ...(await profileCommandChecks(root, worktree, config, changed)),
        coverage,
      ];
      await removeWorktree();
      await turn?.release();
      const attribution = attributeFailures({ request, stories: stories.map((id) => `${request}/${id}`), failed: runners.failed });
      await appendStep(root, requestCheckRecord({ at: clock(), level: config.level, request, head, checks, attribution, platform: process.platform }));
      const acceptance = await acceptanceGate(root, request, checks, true, config.level, clock);
      return { ok: true, run: { head, checks, attribution, acceptance, state: await commitRecords(root, request, head, checks) } };
    } finally {
      await removeCommandTempDir(scratch);
    }
  } finally {
    await removeWorktree();
  }
}
