/**
 * A fake `claude` executable for integration tests: it never calls a model.
 * It reads the scenario named by FX_FAKE_CLAUDE and, for the n-th run, applies that run's file
 * changes in its working folder, prints that run's output file and exits with its code.
 * `--version` prints the scenario's version. Every call is logged to the scenario's log file, with whether
 * `ANTHROPIC_API_KEY` was set, the sorted names of the environment variables it received, and the values of `VITEST_MAX_WORKERS`,
 * `GIT_CONFIG_GLOBAL`, `XDG_CONFIG_HOME` with whether that folder exists during the call, and `CLAUDE_CODE_TMPDIR`,
 * its process ID and its time. A run with a `stream` writes its lines each after a delay instead of its output file,
 * logs each line written and every `SIGTERM` received with its time, and can ignore `SIGTERM`.
 */
import { execFileSync, spawn } from "node:child_process";
import { appendFileSync, chmodSync, existsSync, linkSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync, writeSync } from "node:fs";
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
  /** Lines written to stdout in order, each after its delay, in place of `output`. */
  readonly stream?: readonly { readonly line: string; readonly delayMs?: number }[];
  /** Lines written when `SIGTERM` arrives, right before exiting with 143. */
  readonly onTerm?: readonly string[];
  /** Log `SIGTERM` and go on. */
  readonly ignoreTerm?: boolean;
  /** A command started before the stream, left running; its process ID is logged. */
  readonly child?: readonly string[];
  /** Milliseconds to wait after the stream before exiting. */
  readonly linger?: number;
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
  /** Absolute path of a folder whose mode and entry names are logged as soon as the run starts; nothing is logged when it is missing. */
  readonly inspect?: string;
  /** Files whose text is logged, with `read`, as soon as the run starts, by path relative to the working folder; nothing is logged for a missing one. */
  readonly read?: readonly string[];
  /** Name of a folder of mode 0000, with a file in it, to leave under `CLAUDE_CODE_TMPDIR`. */
  readonly closedFolder?: string;
  /** Absolute path of a file: after its changes, the run waits until it exists before it prints and exits. */
  readonly until?: string;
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
    testWorkers: process.env["VITEST_MAX_WORKERS"],
    gitConfigGlobal,
    xdgConfigHome,
    xdgConfigHomeExists: xdgConfigHome !== undefined && existsSync(xdgConfigHome),
    claudeCodeTmpdir: process.env["CLAUDE_CODE_TMPDIR"],
    pid: process.pid,
    at: Date.now(),
  }) + "\n",
);
const run = scenario.runs[Math.min(previous, scenario.runs.length - 1)] ?? {};
if (run.inspect !== undefined && existsSync(run.inspect)) log({ inspected: run.inspect, mode: statSync(run.inspect).mode & 0o777, names: readdirSync(run.inspect) });
for (const path of run.read ?? []) if (existsSync(path)) log({ read: path, text: readFileSync(path, "utf8") });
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
if (run.closedFolder !== undefined) {
  const closed = join(process.env["CLAUDE_CODE_TMPDIR"] ?? "", run.closedFolder);
  mkdirSync(closed);
  writeFileSync(join(closed, "file"), "");
  chmodSync(closed, 0o000);
}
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
while (run.until !== undefined && !existsSync(run.until)) await new Promise((resolve) => setTimeout(resolve, 50));
if (run.stream !== undefined) await playStream(run, run.stream);
if (run.background !== undefined) {
  const child = spawn("sleep", ["60"], { stdio: "ignore" });
  writeFileSync(run.background, `${String(child.pid)} ${String(process.pid)}`);
  child.unref();
}
if (run.output !== undefined) process.stdout.write(readFileSync(run.output, "utf8"));
process.exit(run.exit ?? 0);

function log(entry: Readonly<Record<string, unknown>>): void {
  appendFileSync(scenario.log, JSON.stringify(entry) + "\n");
}

async function playStream(fake: FakeRun, lines: readonly { readonly line: string; readonly delayMs?: number }[]): Promise<never> {
  process.on("SIGTERM", () => {
    log({ signal: "SIGTERM", at: Date.now() });
    if (fake.ignoreTerm === true) return;
    for (const line of fake.onTerm ?? []) writeSync(1, line + "\n");
    process.exit(143);
  });
  const [command, ...rest] = fake.child ?? [];
  if (command !== undefined) log({ childPid: spawn(command, rest, { stdio: "ignore" }).pid });
  for (const item of lines) {
    await new Promise((resolve) => setTimeout(resolve, item.delayMs ?? 0));
    writeSync(1, item.line + "\n");
    log({ wrote: item.line, at: Date.now() });
  }
  await new Promise((resolve) => setTimeout(resolve, fake.linger ?? 0));
  process.exit(fake.exit ?? 0);
}
