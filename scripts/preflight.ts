import { spawn, spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { availableParallelism, homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { stripVTControlCharacters } from "node:util";
import { scopeCheck, type Scope } from "../packages/kernel/src/check/check-scope.ts";
import { readScope } from "../packages/kernel/src/loop/check-scope.ts";
import { requestStatus } from "../packages/kernel/src/measure/status.ts";
import { MachineTurnError, takeMachineTurn, type MachineTurn } from "../packages/kernel/src/state/machine-turn.ts";
import { MACHINE_MARK } from "../packages/kernel/src/story/machine-turn.ts";
import { parseRecords } from "../packages/kernel/src/measure/status-format.ts";
import { withTestWorkers } from "../packages/kernel/src/story/test-workers.ts";
import { readLoopConfig, readSchedulerConfig } from "../packages/kernel/src/story/config.ts";
import type { StepRecord } from "../packages/kernel/src/story/steps.ts";
import { scanRepository } from "./npx-check.ts";
import { fullMacosDetail, NOT_NEEDED, skipAllowed, STEP_NAMES, testCounts, type StepStatus } from "./preflight-check.ts";
import { findReliance, reducedRun, reliesLine, uncoveredTest, type ReducedRun, type Reliance } from "./request-reuse.ts";
import { integrationTestFiles } from "./test-platform.ts";

/**
 * Runs the cheap checks on the committed head and prints one summary block on stdout (the output of each command goes to
 * stderr). Run by scripts/preflight.sh; the block is pasted in the pull request and read by scripts/preflight-check.ts.
 *
 * Exits 0 when every step passes or is skipped for its reason, 1 otherwise, 2 on wrong usage or outside a git repository.
 * Writes nothing in the repository.
 *
 * A run with a test step first takes the turn of the machine (packages/kernel/src/state/machine-turn.ts), keeps it until it
 * ends, and reads the state of git after the wait. Every command of its steps is marked FX_MACHINE=skip.
 *
 * The commit of HEAD and the state of the files are read at the start and again after the last step: `clean` fails when
 * HEAD moved or a file changed in between, or when git cannot read the state of the files. The repeated runs of the changed test files go side by side, the host tests
 * last and one at a time. Test files that a full run shows as slow are named on stderr.
 *
 * The step `scope` says what kind of change this is, by the table of origin/main (docs/kernel/code-quality.md); a check that the
 * change does not need is skipped with that reason, and a document that tests read runs these tests only.
 *
 * On macOS, when a passing request check exists for the same code (scripts/request-reuse.ts, which also says what that
 * gives up), test-linux and test-macos run only the host tests and scripts/test, each file once. The block then names that
 * request check. Any doubt is the full run, its reason on stderr; a test of a package that no component covers is one. flaky never relies on it: one pass says nothing of a
 * flaky test, so every changed test file still runs 3 times.
 */

export interface StepResult {
  readonly name: string;
  readonly status: StepStatus;
  readonly detail: string;
}

const ZERO_SHA = "0".repeat(40);
/** What `pnpm test:macos` takes, from its own config. Read in a process of its own: the config changes the environment. */
function macosInclude(root: string): readonly string[] {
  const print = "const { default: config } = await import(process.argv[1]); process.stdout.write(JSON.stringify(config.test.include));";
  const child = spawnSync(process.execPath, ["--input-type=module", "--eval", print, pathToFileURL(join(root, MACOS_CONFIG)).href], { cwd: root, encoding: "utf8" });
  if (child.status !== 0) throw new Error(`${MACOS_CONFIG} gives no list of files: ${child.stderr}`);
  return JSON.parse(child.stdout) as readonly string[];
}

const MACOS_CONFIG = "vitest.integration.macos.config.ts";
const KERNEL_MAIN = join(dirname(fileURLToPath(import.meta.url)), "..", "packages", "kernel", "src", "cli", "main.ts");
const SHELLCHECK_MISSING = "shellcheck is not installed (installing it needs the user's OK)";

const INTEGRATION = ["-c", "vitest.integration.config.ts"];
const RUNS_OF_A_TEST_FILE = [1, 2, 3];
const REPEATED_RUNS_AT_ONCE = 8;
const SLOW_FILE_SECONDS = 90;

function isIntegration(path: string): boolean {
  return path.split("/").includes("integration");
}

/** A test that applies a sandbox itself or works in the repository root: it cannot run beside another. */
function isHostTest(path: string): boolean {
  return /(^|\/)test\/integration\/host\//.test(path);
}

interface TreeState {
  readonly head: string;
  /** Undefined when git could not read them. */
  readonly changes: readonly string[] | undefined;
}

/** The step `clean`, from the state read at the start and at the end of the run. */
function cleanResult(start: TreeState, end: TreeState): StepResult {
  const short = (head: string): string => head.slice(0, 12);
  const before = start.changes ?? [];
  const after = end.changes ?? [];
  const moved = after.length > 0 && after.join("\n") !== before.join("\n");
  const problems = [
    ...(start.changes === undefined ? ["git status failed at the start of the run"] : []),
    ...(before.length === 0 ? [] : [`uncommitted changes: ${String(before.length)} paths`]),
    ...(start.head === end.head ? [] : [`HEAD moved during the run: ${short(start.head)} to ${short(end.head)}`]),
    ...(end.changes === undefined ? ["git status failed at the end of the run"] : []),
    ...(moved ? [`uncommitted changes at the end of the run: ${String(after.length)} paths`] : []),
  ];
  return problems.length === 0 ? outcome("clean", "pass", "no uncommitted change") : outcome("clean", "fail", problems.join("; "));
}

/** How many repeated runs go at one time, from VITEST_MAX_WORKERS. */
function repeatedRunsAtOnce(workers: string | undefined): number {
  const count = /^\d+$/.test(workers ?? "") ? Number(workers) : 0;
  return Math.max(1, Math.min(count, REPEATED_RUNS_AT_ONCE));
}

/** The report lines of the integration test files over the limit, from the output of each full test run. */
function slowFileLines(outputs: readonly string[]): string[] {
  const slowest = new Map<string, number>();
  for (const output of outputs) {
    const sums = new Map<string, number>();
    for (const line of stripVTControlCharacters(output).split("\n")) {
      const [, file, ms] = /^\s*[^\w\s]\s+(\S+) > .* (\d+)ms\s*$/.exec(line) ?? [];
      if (file !== undefined && isIntegration(file)) sums.set(file, (sums.get(file) ?? 0) + Number(ms));
    }
    for (const [file, sum] of sums) slowest.set(file, Math.max(sum, slowest.get(file) ?? 0));
  }
  return [...slowest]
    .filter(([, ms]) => ms > SLOW_FILE_SECONDS * 1000)
    .map(([file, ms]) => `preflight: slow test file: ${file}: ${String(Math.ceil(ms / 1000))} s of tests (over ${String(SLOW_FILE_SECONDS)} s)`);
}

function outcome(name: string, status: StepStatus, detail: string): StepResult {
  return { name, status, detail: detail.replace(/\s+/g, " ").trim() };
}

/** Problem of a records file, or undefined when it is sound: `base` and `head` are the lines of origin/main and HEAD. */
export function recordsProblem(file: string, base: readonly string[], head: readonly string[] | undefined): string | undefined {
  if (head === undefined) return `${file}: file is missing`;
  for (const [index, line] of head.entries()) {
    try {
      JSON.parse(line);
    } catch {
      return `${file}: line ${String(index + 1)} is not JSON`;
    }
  }
  const added = new Map<string, number>();
  let cursor = 0;
  for (const [index, line] of base.entries()) {
    const found = head.indexOf(line, cursor);
    if (found < 0) return `${file}: line ${String(index + 1)} of origin/main is missing`;
    for (let skipped = cursor; skipped < found; skipped += 1) {
      const text = head[skipped] ?? "";
      if (added.has(text)) return `${file}: line ${String(skipped + 1)} added twice`;
      added.set(text, skipped);
    }
    cursor = found + 1;
  }
  for (let rest = cursor; rest < head.length; rest += 1) {
    const text = head[rest] ?? "";
    if (added.has(text)) return `${file}: line ${String(rest + 1)} added twice`;
    added.set(text, rest);
  }
  return undefined;
}

/** The result line of a block: pass when every step passes or is skipped for its reason. */
export function resultOf(steps: readonly StepResult[], platform: string): "pass" | "fail" {
  const ok = steps.every((step) => step.status === "pass" || (step.status === "skip" && skipAllowed(step, platform, steps)));
  return ok && steps.length === STEP_NAMES.length ? "pass" : "fail";
}

/** The summary block; `relies` names the request check the test steps rely on, when they do. */
export function renderBlock(head: string, base: string, platform: string, steps: readonly StepResult[], relies?: Reliance): string {
  return [
    "<!-- preflight v1 -->",
    "preflight v1",
    `head ${head}`,
    `base ${base}`,
    `platform ${platform}`,
    ...(relies === undefined ? [] : [reliesLine(relies)]),
    ...steps.map((step) => `step ${step.name} ${step.status} ${step.detail}`.trimEnd()),
    `result ${resultOf(steps, platform)}`,
    "<!-- /preflight -->",
    "",
  ].join("\n");
}

function lines(text: string): string[] {
  return text.split("\n").filter((line) => line !== "");
}

function recordLines(text: string): string[] {
  const all = text.split("\n");
  if (all.at(-1) === "") all.pop();
  return all;
}

interface Output {
  readonly status: number;
  readonly stdout: string;
}

interface Heard extends Output {
  /** Both streams, in the order of arrival. */
  readonly text: string;
}

/** Writes on stderr and waits until it is written, so that a later child does not write before it. */
function say(text: string): Promise<void> {
  return new Promise((resolve) => {
    process.stderr.write(text, () => { resolve(); });
  });
}

/** Runs every item, at most `atOnce` at one time; the results are in the order of the items. */
async function inPool<Item, Result>(items: readonly Item[], atOnce: number, run: (item: Item) => Promise<Result>): Promise<Result[]> {
  const results: Result[] = [];
  const queue = items.entries();
  const worker = async (): Promise<void> => {
    for (const [index, item] of queue) results[index] = await run(item);
  };
  await Promise.all(Array.from({ length: atOnce }, worker));
  return results;
}

function macosResult({ status, text }: Heard): StepResult {
  if (status !== 0) return outcome("test-macos", "fail", `pnpm test:macos exit ${String(status)}`);
  const counts = testCounts(text);
  return counts === undefined ? outcome("test-macos", "fail", "pnpm test:macos exit 0, but no test passed") : outcome("test-macos", "pass", fullMacosDetail(counts));
}

class Checks {
  readonly root: string;

  constructor(root: string) {
    this.root = root;
  }

  git(args: readonly string[]): Output {
    const result = spawnSync("git", args, { cwd: this.root, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
    return { status: result.status ?? -1, stdout: result.stdout };
  }

  /** Runs a command with its output on stderr; the exit status, or -1 when it could not run. */
  command(command: string, args: readonly string[], env?: NodeJS.ProcessEnv): number {
    const result = spawnSync(command, args, { cwd: this.root, stdio: ["ignore", 2, 2], ...(env === undefined ? {} : { env }) });
    return result.status ?? -1;
  }

  /** Runs a command and keeps its output; `echo` also writes it on stderr as it comes. */
  heard(command: string, args: readonly string[], echo: boolean): Promise<Heard> {
    return new Promise((resolve) => {
      const child = spawn(command, args, { cwd: this.root, stdio: ["ignore", "pipe", "pipe"] });
      const all: Buffer[] = [];
      const out: Buffer[] = [];
      const keep = (chunk: Buffer): void => {
        all.push(chunk);
        if (echo) process.stderr.write(chunk);
      };
      child.stdout.on("data", (chunk: Buffer) => {
        out.push(chunk);
        keep(chunk);
      });
      child.stderr.on("data", keep);
      const done = (status: number): void => {
        const result = { status, stdout: Buffer.concat(out).toString("utf8"), text: Buffer.concat(all).toString("utf8") };
        void say("").then(() => { resolve(result); });
      };
      child.on("error", () => { done(-1); });
      child.on("close", (status) => { done(status ?? -1); });
    });
  }

  changed(filter: string): string[] {
    const diff = this.git(["diff", "--name-only", "-z", ...(filter === "" ? [] : [`--diff-filter=${filter}`]), "origin/main...HEAD"]);
    return diff.stdout.split("\0").filter((path) => path !== "");
  }

  state(): TreeState {
    const head = this.git(["rev-parse", "HEAD"]).stdout.trim();
    const status = this.git(["status", "--porcelain", "--untracked-files=all"]);
    return { head, changes: status.status === 0 ? lines(status.stdout) : undefined };
  }

  merge(): StepResult {
    const base = this.git(["rev-parse", "--verify", "--quiet", "origin/main"]);
    if (base.status !== 0) return outcome("merge", "fail", "origin/main not found; fetch it and run the preflight again");
    const ancestor = this.git(["merge-base", "--is-ancestor", "origin/main", "HEAD"]);
    if (ancestor.status === 0) return outcome("merge", "pass", "origin/main is merged");
    const short = this.git(["rev-parse", "--short", "origin/main"]).stdout.trim();
    return outcome("merge", "fail", `origin/main ${short} is not merged; merge it and run the preflight again`);
  }

  /** The kind of the change and why; a scope that cannot be read is code, and only a bad table of the change fails. */
  scope(read: Scope | string): StepResult {
    if (typeof read === "string") return outcome("scope", "pass", `code ${read}`);
    const first = read.problems[0];
    return first === undefined ? outcome("scope", "pass", `${read.kind} ${read.why}`) : outcome("scope", "fail", `${first.code} ${first.message}`);
  }

  accepted(): StepResult {
    const status = this.command(process.execPath, [KERNEL_MAIN, "check", "accepted", "--base", "origin/main"]);
    return outcome("accepted", status === 0 ? "pass" : "fail", `fx check accepted exit ${String(status)}`);
  }

  records(): StepResult {
    const listed = lines(this.git(["ls-tree", "-r", "--name-only", "origin/main", "--", ".factory/state/"]).stdout);
    const files = listed.filter((file) => /^\.factory\/state\/[^/]+\.jsonl$/.test(file));
    for (const file of files) {
      const base = recordLines(this.git(["show", `origin/main:${file}`]).stdout);
      const head = this.git(["show", `HEAD:${file}`]);
      const found = recordsProblem(file, base, head.status === 0 ? recordLines(head.stdout) : undefined);
      if (found !== undefined) return outcome("records", "fail", found);
    }
    return outcome("records", "pass", `${String(files.length)} files`);
  }

  /** The step records of origin/main. A line that is no record is left out, as `fx status check` does. */
  mainSteps(): readonly StepRecord[] {
    return lines(this.git(["show", "origin/main:.factory/state/steps.jsonl"]).stdout).flatMap((line) => {
      const read = parseRecords(line);
      return read.ok ? (read.records as readonly StepRecord[]) : [];
    });
  }

  /** Whether `fx gate status` says that this gate of the target is valid; a command that fails or says nothing of it is a no. */
  gatePasses(target: string, stage: "specs" | "architecture"): boolean {
    const result = spawnSync(process.execPath, [KERNEL_MAIN, "gate", "status", target], { cwd: this.root, encoding: "utf8" });
    return result.status === 0 && new RegExp(`^${stage}: pass\\b`, "m").test(result.stdout);
  }

  gates(): StepResult {
    const requests = new Set<string>();
    for (const path of this.changed("")) {
      const match = /^\.factory\/requests\/(REQ-\d+)\//.exec(path);
      if (match?.[1] !== undefined) requests.add(match[1]);
    }
    if (requests.size === 0) return outcome("gates", "skip", "no request changed");
    const main = { name: "origin/main", main: true, steps: this.mainSteps(), runs: [], gates: [] };
    const stale: string[] = [];
    const plans: string[] = [];
    let count = 0;
    for (const request of [...requests].sort()) {
      const stories = lines(this.git(["ls-tree", "-r", "--name-only", "HEAD", "--", `.factory/requests/${request}/stories/`]).stdout);
      const ids = stories.flatMap((path) => /\/(S-\d+)\.md$/.exec(path)?.[1] ?? []);
      count += ids.length;
      stale.push(...ids.map((id) => `${request}/${id}`).filter((story) => !this.gatePasses(story, "specs")));
      // The rule of `fx status check`: a request is delivered once all its stories have landed on main, whatever its branch holds.
      const facts = { plan: { lots: [] }, requests: { [request]: { folder: true, wave: "", stories: ids } }, sources: [main], branches: {}, reviews: [], ahead: [] };
      const delivered = requestStatus(facts, request).state === "merged";
      const planned = this.git(["cat-file", "-e", `HEAD:.factory/requests/${request}/architecture.md`]).status === 0;
      if (planned && !delivered && !this.gatePasses(request, "architecture")) plans.push(request);
    }
    const missing = [...(stale.length === 0 ? [] : [`no specs gate: ${stale.join(", ")}`]), ...(plans.length === 0 ? [] : [`no architecture gate: ${plans.join(", ")}`])];
    return missing.length === 0 ? outcome("gates", "pass", `${String(count)} stories with a specs gate`) : outcome("gates", "fail", missing.join("; "));
  }

  script(name: string, script: string, args: readonly string[]): StepResult {
    return this.scriptResult(name, script, this.command("pnpm", args));
  }

  scriptResult(name: string, script: string, status: number): StepResult {
    return status === 0 ? outcome(name, "pass", `pnpm ${script} exit 0`) : outcome(name, "fail", `pnpm ${script} exit ${String(status)}`);
  }

  /** The security scan of the code. It is a process of its own: it goes on while the steps after its start run. */
  async sast(): Promise<StepResult> {
    const { status } = await this.heard(process.execPath, [KERNEL_MAIN, "check", "sast"], true);
    return outcome("sast", status === 0 ? "pass" : "fail", `fx check sast exit ${String(status)}`);
  }

  /** One test step of a run that relies on a request check: the cheap scripts of the full command, then the files. */
  reduced(name: string, scripts: readonly string[], runs: readonly (readonly string[])[], detail: string): StepResult {
    for (const script of scripts) {
      const status = this.command(process.execPath, [script]);
      if (status !== 0) return outcome(name, "fail", `${script} exit ${String(status)}`);
    }
    for (const args of runs) {
      const status = this.command("pnpm", ["exec", "vitest", "run", ...args]);
      if (status !== 0) return outcome(name, "fail", `vitest exit ${String(status)}`);
    }
    return outcome(name, "pass", detail);
  }

  /** The test steps of a change of documents: none, or the tests that read one of them. */
  documentTests(platform: string, tests: readonly string[]): StepResult[] {
    const macos = outcome("test-macos", "skip", platform === "darwin" ? NOT_NEEDED : "not macOS");
    if (tests.length === 0) return [outcome("test-linux", "skip", NOT_NEEDED), macos];
    const integration = tests.filter(isIntegration);
    const unit = tests.filter((path) => !isIntegration(path));
    const runs = [unit, integration.length === 0 ? [] : [...INTEGRATION, ...integration]].filter((args) => args.length > 0);
    return [this.reduced("test-linux", [], runs, `only the tests that read a changed document, ${String(tests.length)} files`), macos];
  }

  async testSteps(platform: string, run: ReducedRun | undefined): Promise<StepResult[]> {
    if (run === undefined) return this.fullTestSteps(platform);
    const detail = (files: number): string => `host tests and scripts/test only, ${String(files)} files; the rest relied on the request check`;
    return [
      this.reduced(
        "test-linux",
        ["scripts/check-tests.ts", "scripts/check-toolchain-pins.ts", "scripts/check-platform-tests.ts"],
        [run.unit, [...INTEGRATION, ...run.linux]],
        detail(run.unit.length + run.linux.length),
      ),
      this.reduced("test-macos", ["scripts/gate-canaries.ts"], [[...INTEGRATION, ...run.macos]], detail(run.macos.length)),
    ];
  }

  /** The reliance on a request check and the files left to run, or why the run is a full one. */
  reuse(head: string, base: string, platform: string): { readonly relies: Reliance; readonly run: ReducedRun } | string {
    if (platform !== "darwin") return "not macOS";
    // The components of origin/main: the check ran with those of the main checkout, never with ones this branch adds.
    const config = this.git(["show", `${base}:.factory/project.yaml`]);
    if (config.status !== 0) return "the components of origin/main are not readable";
    const components = Object.values(readLoopConfig(config.stdout).components).flatMap((component) => (component.profile === undefined ? [] : [component.path]));
    const found = findReliance(this.root, head, base, components.length);
    if (!found.ok) return found.reason;
    const uncovered = uncoveredTest(lines(this.git(["ls-files", "--", "packages/*.test.ts"]).stdout), components);
    if (uncovered !== undefined) return `${uncovered} is in no component, so the request check did not run it`;
    try {
      const unit = readdirSync(join(this.root, "scripts", "test", "unit"), { recursive: true, encoding: "utf8" })
        .filter((path) => path.endsWith(".test.ts"))
        .map((path) => `scripts/test/unit/${path}`);
      const run = reducedRun(integrationTestFiles(this.root), unit, macosInclude(this.root));
      return run === undefined ? "no host test or no test of the scripts was found" : { relies: { request: found.request, head: found.head }, run };
    } catch (error) {
      return `the test files are not readable: ${String(error)}`;
    }
  }

  async fullTestSteps(platform: string): Promise<StepResult[]> {
    const linux = await this.heard("pnpm", ["test:linux"], true);
    const macos = platform === "darwin" ? await this.heard("pnpm", ["test:macos"], true) : undefined;
    for (const line of slowFileLines([linux.stdout, macos?.stdout ?? ""])) await say(`${line}\n`);
    return [
      this.scriptResult("test-linux", "test:linux", linux.status),
      macos === undefined ? outcome("test-macos", "skip", "not macOS") : macosResult(macos),
    ];
  }

  /** One run of one test file; its whole output is written under its name when it ends. */
  async repeatedRun({ file, attempt }: { readonly file: string; readonly attempt: number }): Promise<{ readonly file: string; readonly attempt: number; readonly status: number }> {
    const config = isIntegration(file) ? INTEGRATION : [];
    const { status, text } = await this.heard("pnpm", ["exec", "vitest", "run", ...config, file], false);
    const end = text === "" || text.endsWith("\n") ? "" : "\n";
    await say(`preflight: flaky ${file} run ${String(attempt)} exit ${String(status)}\n${text}${end}`);
    return { file, attempt, status };
  }

  async flaky(platform: string): Promise<StepResult> {
    let tests = this.changed("AMR").filter((path) => path.endsWith(".test.ts"));
    const listFile = join(this.root, "scripts", "macos-integration-tests.txt");
    if (platform !== "darwin" && existsSync(listFile)) {
      const macOnly = new Set(lines(readFileSync(listFile, "utf8")).filter((line) => !line.startsWith("#")).map((line) => line.trim()));
      tests = tests.filter((path) => !macOnly.has(path));
    }
    if (tests.length === 0) return outcome("flaky", "skip", "no test file changed");
    const jobs = tests.flatMap((file) => RUNS_OF_A_TEST_FILE.map((attempt) => ({ file, attempt })));
    const run = (job: (typeof jobs)[number]) => this.repeatedRun(job);
    const beside = await inPool(jobs.filter(({ file }) => !isHostTest(file)), repeatedRunsAtOnce(process.env["VITEST_MAX_WORKERS"]), run);
    const alone = await inPool(jobs.filter(({ file }) => isHostTest(file)), 1, run);
    const failed = [...beside, ...alone].filter(({ status }) => status !== 0);
    const failures = tests.flatMap((file) => {
      const attempts = failed.filter((job) => job.file === file).map((job) => job.attempt);
      return attempts.length === 0 ? [] : [`${file} failed run ${attempts.join(", ")}`];
    });
    return failures.length === 0 ? outcome("flaky", "pass", `${String(tests.length)} files, 3 runs each`) : outcome("flaky", "fail", failures.join("; "));
  }

  shellcheck(): StepResult {
    const files = this.changed("AMR").filter((path) => path.endsWith(".sh") || path.startsWith(".githooks/"));
    if (files.length === 0) return outcome("shellcheck", "skip", "no shell file changed");
    if (spawnSync("shellcheck", ["--version"], { stdio: "ignore" }).error !== undefined) return outcome("shellcheck", "fail", SHELLCHECK_MISSING);
    const status = this.command("shellcheck", files);
    return status === 0 ? outcome("shellcheck", "pass", `${String(files.length)} files`) : outcome("shellcheck", "fail", `shellcheck exit ${String(status)}`);
  }

  npx(): StepResult {
    const problems = scanRepository(this.root);
    const first = problems[0];
    if (first === undefined) return outcome("npx", "pass", "");
    for (const item of problems) process.stderr.write(`${item.message}\n`);
    const count = problems.length;
    return outcome("npx", "fail", `${String(count)} ${count === 1 ? "problem" : "problems"}: ${first.message}`);
  }
}

/** The ceiling of the checkout's `project.yaml`; an absent file has no key. */
function ceilingOf(root: string): number {
  const path = join(root, ".factory", "project.yaml");
  return readSchedulerConfig(existsSync(path) ? readFileSync(path, "utf8") : "").maxParallel;
}

/** What the change from `base` to `head` needs, or why that cannot be known: then every check runs. */
async function scopeOf(root: string, base: string, head: string): Promise<Scope | string> {
  const read = await readScope(root, base, head);
  return "scope" in read ? read.scope : (read.problems[0]?.message ?? "no scope");
}

/** The state of git and the kind of the change that a run judges. */
async function readChange(checks: Checks): Promise<{ readonly start: TreeState; readonly base: string; readonly scope: Scope | string }> {
  const start = checks.state();
  const baseOutput = checks.git(["rev-parse", "--verify", "--quiet", "origin/main"]);
  const base = baseOutput.status === 0 ? baseOutput.stdout.trim() : ZERO_SHA;
  return { start, base, scope: await scopeOf(checks.root, base, start.head) };
}

/** Whether the run has a test step: code, a change whose scope is unknown, or documents that tests read. */
function runsTests(scope: Scope | string): boolean {
  return typeof scope === "string" || scope.kind === "code" || scope.tests.length > 0;
}

async function main(args: readonly string[]): Promise<number> {
  if (args.length > 0) {
    process.stderr.write("usage: scripts/preflight.sh (no argument)\n");
    return 2;
  }
  const top = spawnSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" });
  if (top.status !== 0) {
    process.stderr.write("preflight: not inside a git repository\n");
    return 2;
  }
  const checks = new Checks(top.stdout.trim());
  const before = await readChange(checks);
  let turn: MachineTurn | undefined;
  try {
    if (runsTests(before.scope)) {
      turn = await takeMachineTurn({ home: homedir(), checkout: checks.root, command: "scripts/preflight.ts", env: process.env, print: (line) => void process.stderr.write(`${line}\n`) });
    }
  } catch (error) {
    if (!(error instanceof MachineTurnError)) throw error;
    process.stderr.write(`preflight: ${error.message}\n`);
    return 1;
  }
  // Read again after a wait: what the run proves is what stands now.
  const { start, base, scope } = turn === undefined ? before : await readChange(checks);
  // Every command of the steps inherits the mark: a test that runs fx does not wait for the turn this run holds.
  Object.assign(process.env, MACHINE_MARK);
  // Above a ceiling of 1 the test steps share the cores with the other runs of the machine.
  Object.assign(process.env, withTestWorkers(process.env, ceilingOf(checks.root), availableParallelism()));
  const head = start.head;
  const platform = process.platform;
  const kind = typeof scope === "string" ? "code" : scope.kind;
  const needed = (id: string): boolean => typeof scope === "string" || scopeCheck(scope, id).run;
  const step = (id: string, run: () => StepResult): StepResult => (needed(id) ? run() : outcome(id, "skip", NOT_NEEDED));
  const reuse = kind === "code" ? checks.reuse(head, base, platform) : "only documents changed";
  const relied = typeof reuse === "string" ? undefined : reuse;
  process.stderr.write(typeof reuse === "string" ? `preflight: no reliance on a request check: ${reuse}\n` : `preflight: ${reliesLine(reuse.relies)}\n`);
  // Half a minute: started first, beside the light steps, and awaited before the tests, which load the machine.
  const sast = needed("sast") ? checks.sast() : outcome("sast", "skip", NOT_NEEDED);
  const later: StepResult[] = [
    checks.merge(),
    checks.scope(scope),
    checks.records(),
    checks.gates(),
    checks.accepted(),
    ...["typecheck", "lint", "unused"].map((name) => step(name, () => checks.script(name, name, [name]))),
    await sast,
    ...(typeof scope === "string" || kind === "code" ? await checks.testSteps(platform, relied?.run) : checks.documentTests(platform, scope.tests)),
    needed("flaky") ? await checks.flaky(platform) : outcome("flaky", "skip", NOT_NEEDED),
    step("shellcheck", () => checks.shellcheck()),
    step("npx", () => checks.npx()),
  ];
  const end = checks.state();
  for (const path of end.changes ?? []) process.stderr.write(`preflight: uncommitted at the end of the run: ${path}\n`);
  const steps = [cleanResult(start, end), ...later];
  process.stdout.write(renderBlock(head, base, platform, steps, relied?.relies));
  await turn?.release();
  return resultOf(steps, platform) === "pass" ? 0 : 1;
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2));
