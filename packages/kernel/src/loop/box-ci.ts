import { execFile } from "node:child_process";
import { constants } from "node:fs";
import { appendFile, link, lstat, mkdir, open, readdir, readFile, rename, rm, unlink, writeFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { gated } from "../engine/running.ts";
import {
  checkLog,
  checkStatus,
  fetchEnv,
  fetchToken,
  gateStatus,
  installConfigProblems,
  lockfileProblems,
  lockOwner,
  mainPatchFiles,
  notNeededStatuses,
  onAllowedBranch,
  scriptsProblems,
  treeLinkProblems,
  workflowProblems,
  type BoxState,
  type BoxStatus,
} from "../check/box-ci.ts";
import { parseBoxChecks, type BoxCheck, type KernelCheck } from "../check/box-checks.ts";
import { kernelCheckStatus } from "../check/box-kernel.ts";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import { gitSafetyArgs } from "../story/worktree-git.ts";
import { runKernelCheck, type KernelCheckPorts } from "./box-kernel.ts";
import { readScope } from "./check-scope.ts";

export type { BoxStatus } from "../check/box-ci.ts";

export interface BoxCiInput {
  readonly sha: string;
  readonly repo: { readonly owner: string; readonly repo: string };
  readonly clone: string;
  readonly workParent: string;
  readonly results: string;
}

export interface BoxCiPorts {
  readToken(): Promise<{ token: string } | { problems: Problem[] }>;
  post(status: BoxStatus, token: string): Promise<{ ok: true } | { problems: Problem[] }>;
  install(work: string, store: string): Promise<{ code: number; timedOut: boolean; tunnels: number; refused: number }>;
  runCheck(check: BoxCheck, work: string, projectText: string): Promise<{ code: number; timedOut: boolean; output: string }>;
  /** Needed when `main` declares kernel checks. */
  kernel?: KernelCheckPorts;
  now(): string;
  bootId(): string;
  pidAlive(pid: number): boolean;
  /** Removes one work folder entry; `removeTree` when absent (a test gives its own, to make one removal fail). */
  remove?: (path: string) => Promise<void>;
}

export interface BoxCiOutcome {
  readonly exit: 0 | 1 | 2;
  readonly problems: Problem[];
}

const LOCK_NAME = "factory-box-ci.lock";
/** The umask of hosted CI and of a person's shell. The service's own is 0077, which the work folder and the checks do not take. */
const CHECK_UMASK = 0o022;
const RECORD_NAME = "factory-box-ci.jsonl";
const MAX_LOCKFILE = 4194304;
const CONFIG_TREE_MODES = ["100644", "100755"];

/** Runs git in `cwd` with the kernel's safety arguments, `env` added for this call; never throws on a non-zero exit. */
export function boxGit(args: readonly string[], cwd: string, env?: Readonly<Record<string, string>>): Promise<{ code: number; stdout: string }> {
  return gated(() => new Promise((resolve) => {
    execFile("git", [...gitSafetyArgs("/dev/null"), ...args], { cwd, maxBuffer: 64 * 1024 * 1024, ...(env === undefined ? {} : { env: { ...process.env, ...env } }) }, (error, stdout) => {
      resolve({ code: error === null ? 0 : typeof error.code === "number" ? error.code : 1, stdout });
    });
  }));
}

/** Stops the flow at once with these problems and the exit 2 (step 13). */
class Stop extends Error {
  readonly problems: Problem[];
  constructor(problems: Problem[]) {
    super(problems.map((item) => item.message).join("; "));
    this.problems = problems;
  }
}

function errorCode(error: unknown): string {
  return typeof error === "object" && error !== null && "code" in error ? String((error).code) : "";
}

/** Why a removal failed: the message of `tool()` (exit code and first line of the error), else the code or the text. */
function reason(error: unknown): string {
  return error instanceof Error ? error.message : errorCode(error) || String(error);
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

interface Context {
  held: boolean;
  lockText: string;
  workChecked: boolean;
  leftovers: Problem[];
  recording: boolean;
  main: string;
  checks: readonly BoxCheck[];
  kernelChecks: readonly KernelCheck[];
  kernelProblems: Problem[];
  install: { tunnels: number; refused: number } | null;
  states: Map<string, BoxState>;
  notNeeded: Set<string>;
  resultsGid: number;
  /** The umask of the caller, to give back; null while it is still in force. */
  umask: number | null;
}

/** Runs `file` with `args` on its own: no shell, a fixed environment; rejects when it exits non-zero. */
function tool(file: string, args: readonly string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(file, args, { cwd: "/", env: { PATH: "/usr/bin:/bin", LC_ALL: "C" }, maxBuffer: 1024 * 1024 }, (error, _stdout, stderr) => {
      if (error === null) {
        resolve();
        return;
      }
      // The reason of a failed removal: the exit code and the first line of the tool's own error, printable characters only.
      const first = (stderr.split("\n")[0] ?? "").replace(/[^\x20-\x7e]/g, "").slice(0, 200);
      const code = typeof error.code === "number" ? `exit ${String(error.code)}` : (error.code ?? "failed");
      reject(new Error(`${file} ${code}${first === "" ? "" : `: ${first}`}`, { cause: error }));
    });
  });
}

/**
 * Removes the absolute `path` on its own, however deep it is and whatever modes a check left (REQ-048/S-5, AC-11): a folder is
 * opened with `chmod -R u+rwx` (its failure is not the verdict), then `rm -rf` removes it; both walk by file descriptors, so a
 * name longer than PATH_MAX does not stop them, and neither follows a link met in the walk. A path that is not a folder (a link,
 * a file) is only removed, never opened: `chmod` would follow a link given on its command line.
 */
export async function removeTree(path: string): Promise<void> {
  if (!isAbsolute(path)) throw new Error(`removeTree needs an absolute path: ${path}`);
  const info = await lstat(path).catch(() => undefined);
  if (info === undefined) return;
  if (info.isDirectory()) await tool("/bin/chmod", ["-R", "u+rwx", "--", path]).catch(() => undefined);
  await tool("/bin/rm", ["-rf", "--", path]);
}

async function acquireLock(lock: string, ports: BoxCiPorts, ctx: Context): Promise<boolean> {
  const own = `${lock}.${String(process.pid)}`;
  const stale = `${lock}.stale.${String(process.pid)}`;
  await rm(own, { force: true });
  await rm(stale, { force: true });
  try {
    await writeFile(own, ctx.lockText, { flag: "wx" });
    const tryLink = async (): Promise<boolean> => {
      try {
        await link(own, lock);
        return true;
      } catch (error) {
        if (errorCode(error) === "EEXIST") return false;
        throw error;
      }
    };
    if (await tryLink()) return true;
    const text = await readFile(lock, "utf8").catch(() => undefined);
    if (text === undefined) return false;
    const owner = lockOwner(text, ports.bootId());
    if (owner === "unreadable" || (owner !== "stale" && ports.pidAlive(owner.pid))) return false;
    try {
      await rename(lock, stale);
    } catch (error) {
      if (errorCode(error) === "ENOENT") return false;
      throw error;
    }
    if ((await readFile(stale, "utf8")) !== text) {
      await link(stale, lock).catch((error: unknown) => {
        if (errorCode(error) !== "EEXIST") throw error;
      });
      return false;
    }
    await rm(stale, { force: true });
    return await tryLink();
  } finally {
    await rm(own, { force: true });
    await rm(stale, { force: true });
  }
}

async function readOut(args: readonly string[], cwd: string): Promise<string | null> {
  const result = await boxGit(args, cwd);
  return result.code === 0 ? result.stdout : null;
}

async function mustGit(args: readonly string[], cwd: string): Promise<string> {
  const result = await boxGit(args, cwd);
  if (result.code !== 0) throw new Error(`git ${args[0] ?? ""} failed`);
  return result.stdout;
}

interface Tree {
  readonly mode: string;
  readonly oid: string;
  readonly path: string;
}

function treeEntries(text: string): Tree[] {
  const entries: Tree[] = [];
  for (const record of text.split("\0")) {
    const match = /^(\d{6}) \w+ ([0-9a-f]{40,64})\t([\s\S]*)$/.exec(record);
    if (match?.[1] !== undefined && match[2] !== undefined && match[3] !== undefined) entries.push({ mode: match[1], oid: match[2], path: match[3] });
  }
  return entries;
}

/** The text of the lockfile of `sha`, read from its tree, or the one problem of a lockfile that is not a plain file of at most 4 MiB. */
async function lockfileText(sha: string, clone: string): Promise<{ text: string } | { problems: Problem[] }> {
  const refused = { problems: [problem("BOX_CI_LOCKFILE", "pnpm-lock.yaml: not one regular file of at most 4 MiB", 1)] };
  const listed = await mustGit(["ls-tree", "-z", sha, "--", "pnpm-lock.yaml"], clone);
  const [entry] = treeEntries(listed);
  if (entry === undefined) return { text: "" };
  if (!CONFIG_TREE_MODES.includes(entry.mode)) return refused;
  const size = Number((await readOut(["cat-file", "-s", entry.oid], clone))?.trim());
  if (!Number.isFinite(size) || size > MAX_LOCKFILE) return refused;
  const text = await readOut(["cat-file", "blob", entry.oid], clone);
  return text === null ? refused : { text };
}

async function linkProblems(sha: string, clone: string): Promise<Problem[]> {
  const entries = treeEntries(await mustGit(["ls-tree", "-r", "-z", sha], clone)).filter((entry) => entry.mode === "120000");
  const links: { path: string; target: string }[] = [];
  for (const entry of entries) links.push({ path: entry.path, target: await mustGit(["cat-file", "blob", entry.oid], clone) });
  return treeLinkProblems(links);
}

async function checkResults(results: string, ctx: Context): Promise<Problem[]> {
  const info = await lstat(results).catch(() => undefined);
  const uid = process.getuid?.();
  if (info?.isDirectory() === true && info.uid === uid && (info.mode & 0o027) === 0) {
    ctx.resultsGid = info.gid;
    return [];
  }
  return [problem("BOX_CI_RESULTS_UNSAFE", `${results} must be a folder of this user that no other user can write`, 1)];
}

async function checkWorkParent(workParent: string): Promise<boolean> {
  let info = await lstat(workParent).catch(() => undefined);
  if (info === undefined) {
    await mkdir(workParent, { mode: 0o700 });
    info = await lstat(workParent);
  }
  return info.isDirectory() && info.uid === process.getuid?.() && (info.mode & 0o077) === 0;
}

/** Checks `sha` in the box and reports it as commit statuses (REQ-048/S-5). */
export async function runBoxCi(input: BoxCiInput, ports: BoxCiPorts): Promise<BoxCiOutcome> {
  const ctx: Context = {
    held: false,
    lockText: "",
    workChecked: false,
    leftovers: [],
    recording: false,
    main: "",
    checks: [],
    kernelChecks: [],
    kernelProblems: [],
    install: null,
    states: new Map(),
    notNeeded: new Set(),
    resultsGid: -1,
    umask: null,
  };
  let outcome: BoxCiOutcome;
  try {
    outcome = await flow(input, ports, ctx);
  } catch (error) {
    outcome = { exit: 2, problems: error instanceof Stop ? error.problems : [problem("BOX_CI_ERROR", message(error), 1)] };
  }
  if (!ctx.held) return outcome;
  if (ctx.umask !== null) process.umask(ctx.umask);
  return end(input, ports, ctx, outcome);
}

async function flow(input: BoxCiInput, ports: BoxCiPorts, ctx: Context): Promise<BoxCiOutcome> {
  const { sha, clone, workParent, results } = input;
  const token = await ports.readToken();
  if ("problems" in token) return { exit: 2, problems: token.problems };

  const lock = join(clone, ".git", LOCK_NAME);
  ctx.lockText = `${String(process.pid)} ${ports.bootId()}\n`;
  ctx.held = await acquireLock(lock, ports, ctx);
  if (!ctx.held) return { exit: 2, problems: [problem("BOX_CI_BUSY", `another fx box ci runs in ${clone}`, 1)] };
  const unsafe = await checkResults(results, ctx);
  if (unsafe.length > 0) return { exit: 2, problems: unsafe };

  const url = (await readOut(["remote", "get-url", "origin"], clone))?.trim() ?? "";
  const env = fetchEnv(url, fetchToken(url, input.repo, token.token));
  if ((await boxGit(["fetch", "--no-tags", "--prune", "--no-auto-maintenance", "origin"], clone, env)).code !== 0) {
    return { exit: 2, problems: [problem("BOX_CI_FETCH", 'git fetch origin failed; a private repository needs a token with "Contents: Read-only"', 1)] };
  }
  const mainOut = await readOut(["rev-parse", "--verify", "refs/remotes/origin/main^{commit}"], clone);
  if (mainOut === null) return { exit: 2, problems: [problem("BOX_CI_NO_MAIN", "origin has no main branch", 1)] };
  const main = mainOut.trim();
  const m7 = main.slice(0, 7);

  const parsed = parseBoxChecks((await readOut(["show", `${main}:box/checks.yaml`], clone)) ?? "");
  if (parsed.problems !== undefined) return { exit: 2, problems: parsed.problems.map((item) => problem(item.code, item.message, 1)) };
  const { branches, checks, kernelChecks } = parsed;
  const kernel = ports.kernel;
  if (kernelChecks.length > 0 && kernel === undefined) {
    return { exit: 2, problems: [problem("BOX_CI_ERROR", "main declares kernel checks and there is no way to run them", 1)] };
  }
  const refs = (await readOut(["cat-file", "-e", `${sha}^{commit}`], clone)) === null ? [] : ((await readOut(["branch", "-r", "--contains", sha, "--format=%(refname)"], clone)) ?? "").split("\n");
  if (!onAllowedBranch(refs, branches)) {
    return { exit: 2, problems: [problem("BOX_CI_NOT_ON_BRANCH", `${sha} is on no allowed branch of origin`, 1)] };
  }

  ctx.main = main;
  ctx.checks = checks;
  ctx.kernelChecks = kernelChecks;
  ctx.recording = true;
  await removeLogs(results, sha);
  const token_ = token.token;
  const post = async (status: BoxStatus): Promise<void> => {
    const posted = await ports.post(status, token_);
    if ("problems" in posted) throw new Stop(posted.problems);
    const id = status.context.slice("factory-box/".length);
    if (id !== "gate") ctx.states.set(id, status.state);
  };
  const gate = (state: BoxState, description: string): BoxStatus => ({ state, context: "factory-box/gate", description });
  const onEach = async (state: BoxState, description: string, list: readonly { readonly id: string }[]): Promise<void> => {
    for (const check of list) await post({ state, context: `factory-box/${check.id}`, description });
  };
  const all = [...kernelChecks, ...checks];
  /** Posts the checks as not run, then the gate failed with `description`. */
  const refuse = async (reason: string, description: string, problems: Problem[], list: readonly { readonly id: string }[] = all): Promise<BoxCiOutcome> => {
    await onEach("error", reason, list);
    await post(gate("failure", description));
    return { exit: 1, problems };
  };

  await post(gate("pending", "running"));
  await onEach("pending", "running", all);

  const behind = await boxGit(["merge-base", "--is-ancestor", main, sha], clone);
  if (behind.code === 1) return refuse("not run: behind main", `behind main ${m7}`, []);
  if (behind.code !== 0) throw new Error("git merge-base failed");

  const changed = (await mustGit(["diff", "-z", "--name-only", "--no-renames", main, sha], clone)).split("\0").filter((path) => path !== "");
  const packageFiles: Record<string, { main: string | null; head: string | null }> = {};
  for (const path of changed.filter((item) => item.slice(item.lastIndexOf("/") + 1) === "package.json")) {
    packageFiles[path] = { main: await readOut(["show", `${main}:${path}`], clone), head: await readOut(["show", `${sha}:${path}`], clone) };
  }
  const projectText = (await readOut(["show", `${sha}:.factory/project.yaml`], clone)) ?? "";
  const needsUser = (what: string): string => `${what} vs main ${m7}; needs the user`;

  const mainPatches = (): Promise<string[]> =>
    Promise.all([readOut(["show", `${main}:package.json`], clone), readOut(["show", `${main}:pnpm-workspace.yaml`], clone)]).then(([pkg, workspace]) => mainPatchFiles(pkg, workspace));
  const rules: readonly (readonly [() => Promise<Problem[]> | Problem[], string])[] = [
    [() => workflowProblems(changed, "BOX_CI_WORKFLOWS"), needsUser("workflow files changed")],
    [() => scriptsProblems(packageFiles), needsUser("check scripts changed")],
    [async () => installConfigProblems(changed, packageFiles, await mainPatches()), needsUser("install config changed")],
    [
      async () => {
        const found = await lockfileText(sha, clone);
        return "problems" in found ? found.problems : lockfileProblems(found.text);
      },
      `lockfile leaves the registry on main ${m7}; needs the user`,
    ],
    [() => linkProblems(sha, clone), `a link leaves the tree on main ${m7}; needs the user`],
  ];
  for (const [rule, description] of rules) {
    const problems = await rule();
    if (problems.length > 0) return refuse("not run: needs the user", description, problems);
  }

  if (!(await checkWorkParent(workParent))) {
    return { exit: 2, problems: [problem("BOX_CI_WORK_UNSAFE", `${workParent} must be a 0700 folder of this user`, 1)] };
  }
  ctx.workChecked = true;
  const own = new Set([sha, `${sha}.store`, `${sha}.proxy`, `${sha}.kernel`]);
  const remove = ports.remove ?? removeTree;
  for (const entry of await readdir(workParent)) {
    // Only this commit's own folders must be gone before the run; another commit's leftover is kept as a problem and the run goes on.
    await remove(join(workParent, entry)).catch((error: unknown) => {
      if (own.has(entry)) throw error;
      ctx.leftovers.push(problem("BOX_CI_CLEANUP", `${join(workParent, entry)} could not be removed: ${reason(error)}`, 1));
    });
  }
  const skipped = notNeededStatuses(await readScope(clone, main, sha), all);
  for (const [id, status] of skipped) {
    await post(status);
    ctx.notNeeded.add(id);
  }
  const started = <T extends { readonly id: string }>(list: readonly T[]): T[] => list.filter((check) => !skipped.has(check.id));
  if (kernel !== undefined) {
    const target = { sha, main, clone, folder: join(workParent, `${sha}.kernel`), today: ports.now().slice(0, 10) };
    for (const check of started(kernelChecks)) {
      const result = await runKernelCheck(check, target, kernel);
      ctx.kernelProblems.push(...result.problems);
      await post(kernelCheckStatus(check, result));
    }
  }
  const toRun = started(checks);
  if (toRun.length > 0) {
    // From here the checkout, the install and the checks make files with the usual modes: a test sees what it sees in hosted
    // CI. Nobody else reaches them, `workParent` is 0700.
    ctx.umask = process.umask(CHECK_UMASK);
    const work = join(workParent, sha);
    const store = join(workParent, `${sha}.store`);
    await mkdir(store, { mode: 0o700 });
    const cloned = await boxGit(["clone", "--no-hardlinks", "--no-checkout", clone, work], clone);
    const checkedOut = cloned.code === 0 ? await boxGit(["-c", "core.attributesFile=/dev/null", "-C", work, "checkout", "--detach", sha], clone) : cloned;
    if (checkedOut.code !== 0) {
      await post(gate("error", `work folder failed on main ${m7}`));
      return { exit: 2, problems: [problem("BOX_CI_ERROR", "the work folder could not be made", 1)] };
    }

    const installed = await ports.install(work, store);
    ctx.install = { tunnels: installed.tunnels, refused: installed.refused };
    if (installed.code !== 0 || installed.timedOut) return refuse("not run: install failed", `install failed on main ${m7}`, [], toRun);

    for (const check of toRun) {
      const ran = await ports.runCheck(check, work, projectText);
      const status = checkStatus(ran, check);
      // Written before the status is posted: a refused post stops the run.
      if (status.state !== "success") {
        const file = logFile(results, sha, check);
        await writeCheckLog(file, checkLog(check, ran), ctx).catch(() => {
          ctx.leftovers.push(problem("BOX_CI_RECORD", `${file} could not be written`, 1));
        });
      }
      await post(status);
    }
  }
  const final = gateStatus(started(all).map((check) => ctx.states.get(check.id) ?? "pending"), main, skipped.size);
  await post(final);
  return { exit: final.state === "success" ? 0 : 1, problems: [] };
}

const logFile = (results: string, sha: string, check: BoxCheck): string => join(results, `${sha}.${check.id}.log`);

/** Removes the logs of earlier runs of `sha`, also those of a check that `main` no longer declares. */
async function removeLogs(results: string, sha: string): Promise<void> {
  const names = await readdir(results).catch((): string[] => []);
  for (const name of names.filter((item) => item.startsWith(`${sha}.`) && item.endsWith(".log"))) {
    await rm(join(results, name), { force: true }).catch(() => undefined);
  }
}

/** A new file that the group of the results folder reads; a link or a file left at this path is never written through. */
async function writeCheckLog(file: string, text: string, ctx: Context): Promise<void> {
  const flags = constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW;
  const handle = await open(file, flags, 0o640);
  try {
    const info = await handle.stat();
    if (info.gid !== ctx.resultsGid) throw new Error("unsafe");
    await handle.chmod(0o640);
    await handle.writeFile(text);
  } finally {
    await handle.close();
  }
}

async function writeResults(file: string, line: string, ctx: Context): Promise<void> {
  const flags = constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT | constants.O_NOFOLLOW;
  const handle = await open(file, flags, 0o640);
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.uid !== process.getuid?.() || info.gid !== ctx.resultsGid || info.nlink !== 1) throw new Error("unsafe");
    await handle.chmod(0o640);
    await handle.write(line);
  } finally {
    await handle.close();
  }
}

/** Step 14: removes the work folders, appends the record, then removes the lock. */
async function end(input: BoxCiInput, ports: BoxCiPorts, ctx: Context, outcome: BoxCiOutcome): Promise<BoxCiOutcome> {
  const { sha, clone, workParent, results } = input;
  const problems = [...outcome.problems, ...ctx.kernelProblems, ...ctx.leftovers];
  if (ctx.workChecked) {
    for (const path of [join(workParent, sha), join(workParent, `${sha}.store`), join(workParent, `${sha}.proxy`), join(workParent, `${sha}.kernel`)]) {
      await (ports.remove ?? removeTree)(path).catch((error: unknown) => {
        problems.push(problem("BOX_CI_CLEANUP", `${path} could not be removed: ${reason(error)}`, 1));
      });
    }
  }
  if (ctx.recording) {
    const result = outcome.exit === 0 ? "pass" : outcome.exit === 1 ? "fail" : "error";
    const line = `${JSON.stringify({
      record: "box_ci",
      at: ports.now(),
      head: sha,
      main: ctx.main,
      result,
      install: ctx.install,
      checks: [...ctx.kernelChecks, ...ctx.checks].map((check) => ({ id: check.id, state: ctx.states.get(check.id) ?? "pending", ...(ctx.notNeeded.has(check.id) ? { not_needed: true } : {}) })),
    })}\n`;
    const targets: readonly [string, () => Promise<void>][] = [
      [join(clone, ".git", RECORD_NAME), () => appendFile(join(clone, ".git", RECORD_NAME), line)],
      [join(results, `${sha}.jsonl`), () => writeResults(join(results, `${sha}.jsonl`), line, ctx)],
    ];
    for (const [path, write] of targets) {
      await write().catch(() => {
        problems.push(problem("BOX_CI_RECORD", `${path} could not be written`, 1));
      });
    }
  }
  const lock = join(clone, ".git", LOCK_NAME);
  if ((await readFile(lock, "utf8").catch(() => undefined)) === ctx.lockText) await unlink(lock).catch(() => undefined);
  return { exit: outcome.exit, problems };
}
