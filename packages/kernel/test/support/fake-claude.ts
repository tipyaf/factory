/**
 * A fake `claude` executable for integration tests: it never calls a model.
 * It reads the scenario named by FX_FAKE_CLAUDE and, for the n-th run, applies that run's file
 * changes in its working folder, prints that run's output file and exits with its code.
 * `--version` prints the scenario's version. Every call is logged to the scenario's log file, with whether
 * `ANTHROPIC_API_KEY` was set, the sorted names of the environment variables it received, and the values of
 * `GIT_CONFIG_GLOBAL`, `XDG_CONFIG_HOME` with whether that folder exists during the call, and `CLAUDE_CODE_TMPDIR`.
 */
import { execFileSync, spawn } from "node:child_process";
import { appendFileSync, chmodSync, existsSync, linkSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

interface FakeRun {
  /** Git argument lists run in the working folder before the writes, as an agent running git would. */
  readonly git?: readonly (readonly string[])[];
  /** Files to write, relative to the working folder. */
  readonly write?: Readonly<Record<string, string>>;
  readonly delete?: readonly string[];
  /** Make written files writable first, as an agent working around permissions would. */
  readonly force?: boolean;
  /** Path of the stream-JSON output to print. */
  readonly output?: string;
  readonly exit?: number;
  /** Run `git add -A` in the working folder after the writes and deletions. */
  readonly stage?: boolean;
  /** A commit message: after the writes and deletions, stage exactly their paths and commit them. */
  readonly commit?: string;
  /** Files to write once the commit is made, so they stay uncommitted. */
  readonly after?: Readonly<Record<string, string>>;
  /**
   * A file where the pid of a background `sleep 60` and the fake's own pid are written, space-separated: the sleep stays in
   * the fake's process group after the fake exits.
   */
  readonly background?: string;
  /** Symbolic links to make after the writes, by path relative to the working folder: the absolute target of each. */
  readonly symlinks?: Readonly<Record<string, string>>;
  /** Hard links to make after the writes, by path relative to the working folder: the absolute file each names. */
  readonly hardLinks?: Readonly<Record<string, string>>;
  /** Text to append to files by absolute path, outside the working folder too, as a human editing during the run would. */
  readonly append?: Readonly<Record<string, string>>;
}

interface Scenario {
  readonly version: string;
  readonly runs: readonly FakeRun[];
  readonly log: string;
}

const scenario = JSON.parse(readFileSync(process.env["FX_FAKE_CLAUDE"] ?? "", "utf8")) as Scenario;
const args = process.argv.slice(2);
if (args.includes("--version")) {
  appendFileSync(scenario.log, JSON.stringify({ version: true }) + "\n");
  process.stdout.write(`${scenario.version} (Claude Code)\n`);
  process.exit(0);
}
const prompt = readFileSync(0, "utf8");
const previous = existsSync(scenario.log)
  ? readFileSync(scenario.log, "utf8")
      .split("\n")
      .filter((line) => line.startsWith('{"args"')).length
  : 0;
const gitConfigGlobal = process.env["GIT_CONFIG_GLOBAL"];
const xdgConfigHome = process.env["XDG_CONFIG_HOME"];
appendFileSync(
  scenario.log,
  JSON.stringify({
    args,
    prompt,
    cwd: process.cwd(),
    apiKeySet: process.env["ANTHROPIC_API_KEY"] !== undefined,
    envNames: Object.keys(process.env).sort(),
    gitConfigGlobal,
    xdgConfigHome,
    xdgConfigHomeExists: xdgConfigHome !== undefined && existsSync(xdgConfigHome),
    claudeCodeTmpdir: process.env["CLAUDE_CODE_TMPDIR"],
  }) + "\n",
);
const run = scenario.runs[Math.min(previous, scenario.runs.length - 1)] ?? {};
for (const gitArgs of run.git ?? []) execFileSync("git", [...gitArgs], { stdio: "ignore" });
for (const [path, text] of Object.entries(run.write ?? {})) {
  const full = join(process.cwd(), path);
  mkdirSync(dirname(full), { recursive: true });
  if (run.force === true && existsSync(full)) chmodSync(full, 0o644);
  writeFileSync(full, text);
}
for (const path of run.delete ?? []) rmSync(join(process.cwd(), path), { force: true });
for (const [path, target] of Object.entries(run.symlinks ?? {})) {
  const full = join(process.cwd(), path);
  mkdirSync(dirname(full), { recursive: true });
  rmSync(full, { force: true });
  symlinkSync(target, full);
}
for (const [path, target] of Object.entries(run.hardLinks ?? {})) {
  const full = join(process.cwd(), path);
  mkdirSync(dirname(full), { recursive: true });
  rmSync(full, { force: true });
  linkSync(target, full);
}
for (const [path, text] of Object.entries(run.append ?? {})) appendFileSync(path, text);
if (run.stage === true) execFileSync("git", ["add", "-A"], { stdio: "ignore" });
if (run.commit !== undefined) {
  execFileSync("git", ["add", "--", ...Object.keys(run.write ?? {}), ...(run.delete ?? [])], { stdio: "ignore" });
  execFileSync("git", ["commit", "--no-verify", "-q", "-m", run.commit], { stdio: "ignore" });
}
for (const [path, text] of Object.entries(run.after ?? {})) {
  const full = join(process.cwd(), path);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, text);
}
if (run.background !== undefined) {
  const child = spawn("sleep", ["60"], { stdio: "ignore" });
  writeFileSync(run.background, `${String(child.pid)} ${String(process.pid)}`);
  child.unref();
}
if (run.output !== undefined) process.stdout.write(readFileSync(run.output, "utf8"));
process.exit(run.exit ?? 0);
