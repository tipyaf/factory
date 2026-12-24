import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { readLoopConfig } from "../packages/kernel/src/story/config.ts";
import { scanRepository } from "./npx-check.ts";
import { skipAllowed, STEP_NAMES, type StepStatus } from "./preflight-check.ts";
import { findReliance, reducedRun, reliesLine, uncoveredTest, type ReducedRun, type Reliance } from "./request-reuse.ts";
import { integrationTestFiles, readMacosList } from "./test-platform.ts";

/**
 * Runs the cheap checks on the committed head and prints one summary block on stdout (the output of each command goes to
 * stderr). Run by scripts/preflight.sh; the block is pasted in the pull request and read by scripts/preflight-check.ts.
 *
 * Exits 0 when every step passes or is skipped for its reason, 1 otherwise, 2 on wrong usage or outside a git repository.
 * Writes nothing in the repository.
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
const KERNEL_MAIN = join(dirname(fileURLToPath(import.meta.url)), "..", "packages", "kernel", "src", "cli", "main.ts");
const SHELLCHECK_MISSING = "shellcheck is not installed (installing it needs the user's OK)";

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
  const ok = steps.every((step) => step.status === "pass" || (step.status === "skip" && skipAllowed(step.name, step.detail, platform)));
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

  changed(filter: string): string[] {
    const diff = this.git(["diff", "--name-only", "-z", ...(filter === "" ? [] : [`--diff-filter=${filter}`]), "origin/main...HEAD"]);
    return diff.stdout.split("\0").filter((path) => path !== "");
  }

  clean(): StepResult {
    const paths = lines(this.git(["status", "--porcelain", "--untracked-files=all"]).stdout);
    return paths.length === 0
      ? outcome("clean", "pass", "no uncommitted change")
      : outcome("clean", "fail", `uncommitted changes: ${String(paths.length)} paths`);
  }

  merge(): StepResult {
    const base = this.git(["rev-parse", "--verify", "--quiet", "origin/main"]);
    if (base.status !== 0) return outcome("merge", "fail", "origin/main not found; fetch it and run the preflight again");
    const ancestor = this.git(["merge-base", "--is-ancestor", "origin/main", "HEAD"]);
    if (ancestor.status === 0) return outcome("merge", "pass", "origin/main is merged");
    const short = this.git(["rev-parse", "--short", "origin/main"]).stdout.trim();
    return outcome("merge", "fail", `origin/main ${short} is not merged; merge it and run the preflight again`);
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

  gates(): StepResult {
    const requests = new Set<string>();
    for (const path of this.changed("")) {
      const match = /^\.factory\/requests\/(REQ-\d+)\//.exec(path);
      if (match?.[1] !== undefined) requests.add(match[1]);
    }
    if (requests.size === 0) return outcome("gates", "skip", "no request changed");
    const stale: string[] = [];
    let count = 0;
    for (const request of [...requests].sort()) {
      const stories = lines(this.git(["ls-tree", "-r", "--name-only", "HEAD", "--", `.factory/requests/${request}/stories/`]).stdout);
      for (const path of stories) {
        const match = /\/(S-\d+)\.md$/.exec(path);
        if (match?.[1] === undefined) continue;
        const story = `${request}/${match[1]}`;
        count += 1;
        const result = spawnSync(process.execPath, [KERNEL_MAIN, "gate", "status", story], { cwd: this.root, encoding: "utf8" });
        if (!/^specs: pass\b/m.test(result.stdout)) stale.push(story);
      }
    }
    return stale.length === 0
      ? outcome("gates", "pass", `${String(count)} stories with a specs gate`)
      : outcome("gates", "fail", `no specs gate: ${stale.join(", ")}`);
  }

  script(name: string, script: string, args: readonly string[]): StepResult {
    const status = this.command("pnpm", args);
    return status === 0 ? outcome(name, "pass", `pnpm ${script} exit 0`) : outcome(name, "fail", `pnpm ${script} exit ${String(status)}`);
  }

  /** One test step of a run that relies on a request check: the cheap scripts of the full command, then the files. */
  reduced(name: string, scripts: readonly string[], runs: readonly (readonly string[])[], files: number): StepResult {
    for (const script of scripts) {
      const status = this.command(process.execPath, [script]);
      if (status !== 0) return outcome(name, "fail", `${script} exit ${String(status)}`);
    }
    for (const args of runs) {
      const status = this.command("pnpm", ["exec", "vitest", "run", ...args]);
      if (status !== 0) return outcome(name, "fail", `vitest exit ${String(status)}`);
    }
    return outcome(name, "pass", `host tests and scripts/test only, ${String(files)} files; the rest relied on the request check`);
  }

  testSteps(platform: string, run: ReducedRun | undefined): StepResult[] {
    if (run === undefined) return [this.script("test-linux", "test:linux", ["test:linux"]), this.testMacos(platform)];
    const integration = ["-c", "vitest.integration.config.ts"];
    return [
      this.reduced(
        "test-linux",
        ["scripts/check-tests.ts", "scripts/check-toolchain-pins.ts", "scripts/check-platform-tests.ts"],
        [run.unit, [...integration, ...run.linux]],
        run.unit.length + run.linux.length,
      ),
      this.reduced("test-macos", ["scripts/gate-canaries.ts"], [[...integration, ...run.macos]], run.macos.length),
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
      const run = reducedRun(integrationTestFiles(this.root), unit, readMacosList(this.root));
      return run === undefined ? "no host test or no test of the scripts was found" : { relies: { request: found.request, head: found.head }, run };
    } catch (error) {
      return `the test files are not readable: ${String(error)}`;
    }
  }

  testMacos(platform: string): StepResult {
    return platform === "darwin" ? this.script("test-macos", "test:macos", ["test:macos"]) : outcome("test-macos", "skip", "not macOS");
  }

  flaky(platform: string): StepResult {
    let tests = this.changed("AMR").filter((path) => path.endsWith(".test.ts"));
    const listFile = join(this.root, "scripts", "macos-integration-tests.txt");
    if (platform !== "darwin" && existsSync(listFile)) {
      const macOnly = new Set(lines(readFileSync(listFile, "utf8")).filter((line) => !line.startsWith("#")).map((line) => line.trim()));
      tests = tests.filter((path) => !macOnly.has(path));
    }
    if (tests.length === 0) return outcome("flaky", "skip", "no test file changed");
    const failures: string[] = [];
    for (const file of tests) {
      const config = file.split("/").includes("integration") ? ["-c", "vitest.integration.config.ts"] : [];
      const failed: number[] = [];
      for (let attempt = 1; attempt <= 3; attempt += 1) {
        if (this.command("pnpm", ["exec", "vitest", "run", ...config, file]) !== 0) failed.push(attempt);
      }
      if (failed.length > 0) failures.push(`${file} failed run ${failed.join(", ")}`);
    }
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

function main(args: readonly string[]): number {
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
  const head = checks.git(["rev-parse", "HEAD"]).stdout.trim();
  const baseOutput = checks.git(["rev-parse", "--verify", "--quiet", "origin/main"]);
  const base = baseOutput.status === 0 ? baseOutput.stdout.trim() : ZERO_SHA;
  const platform = process.platform;
  const reuse = checks.reuse(head, base, platform);
  const relied = typeof reuse === "string" ? undefined : reuse;
  process.stderr.write(typeof reuse === "string" ? `preflight: full test run: ${reuse}\n` : `preflight: ${reliesLine(reuse.relies)}\n`);
  const steps: StepResult[] = [
    checks.clean(),
    checks.merge(),
    checks.records(),
    checks.gates(),
    checks.script("typecheck", "typecheck", ["typecheck"]),
    checks.script("lint", "lint", ["lint"]),
    ...checks.testSteps(platform, relied?.run),
    checks.flaky(platform),
    checks.shellcheck(),
    checks.npx(),
  ];
  process.stdout.write(renderBlock(head, base, platform, steps, relied?.relies));
  return resultOf(steps, platform) === "pass" ? 0 : 1;
}

if (import.meta.main) process.exit(main(process.argv.slice(2)));
