import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { access, lstat, mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import {
  readSastReport,
  sastArgs,
  SAST_DEPTH_WARNING,
  sastCanaryProblems,
  sastList,
  sastListFailed,
  sastPin,
  sastRuleProblems,
  sastScanProblems,
  type SastReport,
  type SastRuleSet,
} from "../check/sast.ts";
import { applySastBaseline, SAST_BASELINE_FILE, sastFindingText, type SastBaselineResult } from "../check/sast-baseline.ts";
import { git } from "../git/git.ts";
import type { Problem } from "../spec/read.ts";
import { keepGroup } from "../engine/running.ts";

export interface SastInput {
  readonly root: string;
  readonly trackedFile?: string;
  readonly platform: string;
  readonly arch: string;
  readonly pathVariable: string;
  readonly manifestText: string;
  readonly rulesFile: string;
  readonly rules: SastRuleSet;
  readonly timeLimitMs: number;
}

export interface SastRun {
  readonly problems: readonly Problem[];
  readonly files: number;
  readonly accepted: number;
  /** The rules whose search stopped at the depth limit: a longer chain of calls is not followed. Absent when none. */
  readonly depthLimited?: readonly string[];
}

/** The text output of a run; the summary stays the last line. */
export function sastLines(run: SastRun, problemLine: (problem: Problem) => string): string[] {
  const note = run.depthLimited === undefined ? [] : [`note: the search stopped at depth 3 for ${run.depthLimited.join(", ")}: a longer chain of calls from a source to a sink is not followed`];
  return [...run.problems.map(problemLine), ...note, `${String(run.problems.length)} problems in ${String(run.files)} files, ${String(run.accepted)} accepted`];
}

const ended = (problems: readonly Problem[], files = 0): SastRun => ({ problems, files, accepted: 0 });

const textOf = (path: string): Promise<string | undefined> => readFile(path, "utf8").catch(() => undefined);

async function findBinary(pathVariable: string): Promise<string | undefined> {
  for (const folder of pathVariable.split(":").filter((entry) => isAbsolute(entry))) {
    const candidate = join(folder, "opengrep");
    const executable = await access(candidate, constants.X_OK).then(async () => (await stat(candidate)).isFile(), () => false);
    if (executable) return realpath(candidate);
  }
  return undefined;
}

const TIMEOUT: Problem = { code: "SAST_TIMEOUT", message: "the scan did not end within the time limit", line: 1 };

/** The files git lists; `undefined` when git cannot, as in a sandbox that hides the repository of the worktree. */
async function gitList(root: string, deadline: number): Promise<string | undefined> {
  return git(["ls-files", "--deduplicate", "-z"], root, {}, deadline).then(
    (listed) => (listed.code === 0 ? listed.stdout : undefined),
    () => undefined,
  );
}

/** The files that have a value of `working-tree-encoding`, UTF-8 too: git may convert them on a checkout, and the scanner would read another text than the stored one. */
async function convertedFiles(root: string, deadline: number): Promise<ReadonlySet<string>> {
  const converted = [".", ":(exclude,attr:!working-tree-encoding)", ":(exclude,attr:-working-tree-encoding)"];
  const listed = await git(["ls-files", "--deduplicate", "-z", "--", ...converted], root, {}, deadline);
  if (listed.code !== 0) throw new Error(`git ls-files ended with code ${String(listed.code)}`);
  return new Set(listed.stdout.split("\0"));
}

/** Whether `path` is a regular file under `root`, reached through no link. */
async function regularFile(root: string, path: string): Promise<boolean> {
  const parts = path.split("/");
  let current = root;
  for (const [index, part] of parts.entries()) {
    current = join(current, part);
    const info = await lstat(current).catch(() => undefined);
    if (info === undefined || !(index === parts.length - 1 ? info.isFile() : info.isDirectory())) return false;
  }
  return true;
}

async function listTargets(input: SastInput, deadline: number): Promise<{ targets: readonly string[] } | { problems: readonly Problem[] }> {
  let given: string | undefined;
  if (input.trackedFile !== undefined) {
    given = await textOf(input.trackedFile);
    if (given === undefined) return { problems: [sastListFailed("the given list of files cannot be read", input.trackedFile)] };
  }
  const listed = await gitList(input.root, deadline);
  if (Date.now() >= deadline) return { problems: [TIMEOUT] };
  const read = sastList(given, listed);
  if ("problem" in read) return { problems: [read.problem] };
  const converted = listed === undefined ? new Set<string>() : await convertedFiles(input.root, deadline).catch(() => undefined);
  if (Date.now() >= deadline) return { problems: [TIMEOUT] };
  if (converted === undefined) return { problems: [sastListFailed("git cannot tell which files it converts to another encoding")] };
  const unusable: Problem[] = [];
  for (const path of read.targets) {
    if (converted.has(path)) unusable.push(sastListFailed("a listed file has the attribute working-tree-encoding, with which git converts a text on a checkout, so its stored text may not be the one scanned", path));
    if (!(await regularFile(input.root, path))) unusable.push(sastListFailed("a listed file is not a regular file on disk", path));
  }
  return unusable.length > 0 ? { problems: unusable } : { targets: read.targets };
}

type Output = { readonly stdout: string; readonly stderr: string; readonly code: number | null } | "timeout";

/** Runs `program` in its own process group, which is killed at the time limit and once the program has ended. */
function runGroup(program: string, args: readonly string[], cwd: string, env: Readonly<Record<string, string>>, timeoutMs: number): Promise<Output> {
  return new Promise((resolve) => {
    const child = spawn(program, args, { cwd, env: { ...env }, stdio: ["ignore", "pipe", "pipe"], detached: true });
    keepGroup(child);
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    let timedOut = false;
    const killGroup = (): void => {
      try {
        if (child.pid !== undefined) process.kill(-child.pid, "SIGKILL");
      } catch {
        // No process of the group is left.
      }
    };
    const timer = setTimeout(() => {
      timedOut = true;
      killGroup();
      // A process that left the group must not hold the run open through the pipes.
      child.stdout.destroy();
      child.stderr.destroy();
    }, timeoutMs);
    const finish = (code: number | null): void => {
      clearTimeout(timer);
      killGroup();
      resolve(timedOut ? "timeout" : { code, stdout: Buffer.concat(stdout).toString("utf8"), stderr: Buffer.concat(stderr).toString("utf8") });
    };
    child.stdout.on("data", (chunk: Buffer) => stdout.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk));
    child.on("error", (error) => {
      stderr.push(Buffer.from(error.message));
      finish(null);
    });
    child.on("close", finish);
  });
}

type Scan = { readonly report: SastReport } | { readonly problems: readonly Problem[] };

async function scanFolder(program: string, rulesFile: string, folder: string, deadline: number): Promise<Scan> {
  const timeout: Scan = { problems: [TIMEOUT] };
  const remaining = deadline - Date.now();
  if (remaining <= 0) return timeout;
  const home = await mkdtemp(join(tmpdir(), "fx-sast-home-"));
  try {
    const env = { PATH: "/usr/bin:/bin", LANG: "C.UTF-8", HOME: home, TMPDIR: home };
    const output = await runGroup(program, sastArgs(rulesFile), folder, env, remaining);
    if (output === "timeout") return timeout;
    if (output.code !== 0) {
      const said = output.stderr.trim().split("\n")[0] ?? "";
      return { problems: [{ code: "SAST_RUN_FAILED", message: `Opengrep ended with code ${String(output.code)}: ${said}`, line: 1 }] };
    }
    const read = readSastReport(output.stdout, output.stderr);
    return "problem" in read ? { problems: [read.problem] } : read;
  } finally {
    await rm(home, { recursive: true, force: true });
  }
}

/** A new folder of mode 0700 with an empty `.semgrepignore`, filled by `fill`, given to `use` and then removed. */
async function withScanFolder<T>(fill: (folder: string) => Promise<void>, use: (folder: string) => Promise<T>): Promise<T> {
  const folder = await mkdtemp(join(tmpdir(), "fx-sast-scan-"));
  try {
    await writeFile(join(folder, ".semgrepignore"), "");
    await fill(folder);
    return await use(folder);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

export async function runSast(input: SastInput): Promise<SastRun> {
  const deadline = Date.now() + input.timeLimitMs;
  const pin = sastPin(input.manifestText, input.platform, input.arch);
  if ("problem" in pin) return ended([pin.problem]);
  const program = await findBinary(input.pathVariable);
  if (program === undefined) return ended([{ code: "SAST_BINARY_MISSING", message: `no executable opengrep in PATH; install version ${pin.version}`, line: 1 }]);
  const digest = await readFile(program).then((bytes) => createHash("sha256").update(bytes).digest("hex"), () => "unreadable");
  if (digest !== pin.sha256) return ended([{ code: "SAST_BINARY_MISMATCH", message: `${program} is not the pinned Opengrep ${pin.version}: its SHA-256 is ${digest}`, line: 1 }]);
  const refused = sastRuleProblems(await textOf(input.rulesFile), input.rules);
  if (refused.length > 0) return ended(refused);
  const listed = await listTargets(input, deadline);
  if ("problems" in listed) return ended(listed.problems);

  const { targets } = listed;
  const ruleIds = input.rules.rules.map((rule) => rule.id);
  const canaries = input.rules.rules.flatMap((rule) => rule.canary.files);
  const canaryProblems = await withScanFolder(
    async (folder) => {
      for (const file of canaries) await writeFile(join(folder, file.name), file.text());
    },
    async (folder) => {
      const scan = await scanFolder(program, input.rulesFile, folder, deadline);
      if ("problems" in scan) return scan.problems;
      const names = canaries.map((file) => file.name);
      return [...sastScanProblems(names, scan.report, ruleIds), ...sastCanaryProblems(input.rules, scan.report.findings)];
    },
  );
  if (canaryProblems.length > 0) return ended(canaryProblems, targets.length);

  const baselineText = await textOf(join(input.root, SAST_BASELINE_FILE));
  const refusal = (problems: readonly Problem[]): SastBaselineResult => ({ problems, accepted: 0 });
  const uncopied: Problem[] = [];
  const depthLimited: string[] = [];
  const result = await withScanFolder(
    async (folder) => {
      for (const path of targets) {
        await mkdir(dirname(join(folder, path)), { recursive: true });
        const bytes = await readFile(join(input.root, path)).catch(() => undefined);
        if (bytes === undefined) uncopied.push(sastListFailed("a listed file cannot be copied", path));
        // UTF-16, which a compiler reads and the scanner does not, puts one beside each character of code.
        else if (bytes.includes(0)) uncopied.push(sastListFailed("a listed file holds a NUL byte, as UTF-16 text does, so the scanner cannot read it", path));
        else await writeFile(join(folder, path), bytes);
      }
    },
    async (folder) => {
      if (uncopied.length > 0) return refusal(uncopied);
      const scan = await scanFolder(program, input.rulesFile, folder, deadline);
      if ("problems" in scan) return refusal(scan.problems);
      const incomplete = sastScanProblems(targets, scan.report, ruleIds);
      if (incomplete.length > 0) return refusal(incomplete);
      // Past the check above, a depth warning names a rule of the set.
      depthLimited.push(...new Set(scan.report.warnings.flatMap((warning) => SAST_DEPTH_WARNING.exec(warning)?.[1] ?? [])));
      const findings = await Promise.all(
        scan.report.findings.map(async (finding) => ({ ...finding, text: sastFindingText(await readFile(join(folder, finding.path), "utf8"), finding.line, finding.endLine) })),
      );
      return applySastBaseline({ findings, baselineText, ruleIds });
    },
  );
  return { ...result, files: targets.length, ...(depthLimited.length === 0 ? {} : { depthLimited: depthLimited.sort() }) };
}
