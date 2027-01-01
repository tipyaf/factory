import { chmod, lstat, mkdir, readdir, readFile, realpath, rm, rmdir, stat, unlink, writeFile } from "node:fs/promises";
import { basename, dirname, join, relative, resolve } from "node:path";
import { processFacts, readLiveRuns } from "../engine/live-files.ts";
import { git, gitFailure, type GitResult } from "../git/git.ts";
import { RAW_DIR, type PathKind } from "../measure/record.ts";
import {
  alternateEntries,
  isRawName,
  keptReasons,
  localRefs,
  localRemotePath,
  MARK,
  oldOutputs,
  projectId,
  refusal,
  remoteRefs,
  statusFacts,
  unheldWork,
  unreachableCommits,
  type CheckoutArgs,
  type CheckoutFacts,
  type CheckoutPlan,
} from "../story/clean-checkout.ts";
import { isExempt, markedEntries, submoduleEntries, type CleanProblem } from "../story/clean.ts";
import { parseCommandEntry } from "../story/schedule-lines.ts";
import { COPY_EMAIL } from "../story/steps.ts";
import { gitSafetyArgs } from "../story/worktree-git.ts";
import { contentStatus, mainCheckout } from "./clean.ts";
import { livingHolders } from "./schedule-children.ts";
import { readLease } from "./schedule-lock.ts";
import { processAlive } from "./schedule-ports.ts";

const REMOTE_MS = 60_000;
/** The commits that one command line names. */
const SOME = 1000;
const SAFE = ["--no-optional-locks", "--no-replace-objects", ...gitSafetyArgs("/dev/null")];
// git translates what `fsck` prints, which is read here; no grafts file may give a commit another parent
const LOCAL_ENV = { GIT_NO_LAZY_FETCH: "1", GIT_GRAFT_FILE: "/dev/null", LC_ALL: "C" };

export interface CheckoutOutcome {
  readonly plan: CheckoutPlan | undefined;
  readonly removed: boolean;
  readonly problems: readonly CleanProblem[];
}

interface Target {
  readonly root: string;
  readonly folder: string;
  readonly rawTo: string | undefined;
  readonly destination: string | undefined;
}

const codeOf = (error: unknown): string | undefined => (error as NodeJS.ErrnoException).code;
const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** `undefined` only for a path that is not there; any other failure is thrown. */
async function ifThere<T>(found: Promise<T>): Promise<T | undefined> {
  try {
    return await found;
  } catch (error) {
    if (codeOf(error) === "ENOENT" || codeOf(error) === "ENOTDIR") return undefined;
    throw error;
  }
}

async function kindOf(path: string): Promise<PathKind> {
  const info = await ifThere(lstat(path));
  if (info === undefined) return "missing";
  if (info.isSymbolicLink()) return "link";
  return info.isDirectory() ? "folder" : "other";
}

/** The real path, the part that does not exist yet kept as written. */
async function realOf(path: string): Promise<string> {
  const found = await ifThere(realpath(path));
  if (found !== undefined) return found;
  return dirname(path) === path ? path : join(await realOf(dirname(path)), basename(path));
}

/** Whether `child` is `parent` or lies inside it; by file identity, as a file system may ignore the case of names. */
async function isWithin(child: string, parent: string): Promise<boolean> {
  const wanted = await ifThere(stat(parent));
  if (wanted === undefined) return false;
  for (let path = await realOf(child); ; path = dirname(path)) {
    const info = await ifThere(stat(path));
    if (info?.dev === wanted.dev && info.ino === wanted.ino) return true;
    if (dirname(path) === path) return false;
  }
}

/** Git on the named checkout: its own repository, no optional lock, no hook, monitor or lfs filter. */
function runInTarget(target: Target, args: readonly string[], env: Readonly<Record<string, string>> = {}, encoding?: BufferEncoding): Promise<GitResult> {
  const { folder, root } = target;
  const named = ["-C", folder, `--git-dir=${join(folder, ".git")}`, `--work-tree=${folder}`, ...SAFE, ...args];
  return git(named, root, { ...LOCAL_ENV, ...env }, undefined, encoding);
}

async function inTarget(target: Target, args: readonly string[]): Promise<string> {
  const result = await runInTarget(target, args);
  if (result.code !== 0) throw new Error(`git ${args[0] ?? ""} failed: ${gitFailure(result)}`);
  return result.stdout;
}

async function isMainCheckout(target: Target): Promise<boolean> {
  const dotGit = join(target.folder, ".git");
  if ((await kindOf(dotGit)) !== "folder" || (await kindOf(join(dotGit, "commondir"))) !== "missing") return false;
  return inTarget(target, ["rev-parse", "--git-dir"]).then(
    () => true,
    () => false,
  );
}

async function idOf(checkout: string): Promise<string | undefined> {
  const text = await ifThere(readFile(join(checkout, ".factory", "project.yaml"), "utf8"));
  return text === undefined ? undefined : projectId(text);
}

async function refusalOf(cwd: string, target: Target): Promise<string | undefined> {
  const { root, folder, rawTo, destination } = target;
  const folderIsLink = (await kindOf(folder)) === "link";
  let touchesCurrent = false;
  for (const current of [root, cwd]) {
    touchesCurrent ||= (await isWithin(folder, current)) || (await isWithin(current, folder));
  }
  const main = !folderIsLink && !touchesCurrent && (await isMainCheckout(target));
  const own = await idOf(root);
  return refusal({
    folderIsLink,
    touchesCurrent,
    mainCheckout: main,
    sameProject: main && own !== undefined && (await idOf(folder)) === own,
    destination:
      rawTo === undefined || destination === undefined
        ? undefined
        : {
            rootKind: await kindOf(rawTo),
            folderKind: await kindOf(destination),
            insideTarget: (await isWithin(rawTo, folder)) || (await isWithin(destination, folder)),
            marked: (await ifThere(lstat(join(destination, MARK))))?.isFile() === true,
            mode: ((await ifThere(lstat(destination)))?.mode ?? 0) & 0o7777,
          },
  });
}

/** Every `.git` entry below the root, and git's folder of submodules; links are not followed. */
async function nestedEntries(folder: string): Promise<string[]> {
  const found: string[] = [];
  const walk = async (current: string): Promise<void> => {
    for (const entry of await readdir(current, { withFileTypes: true })) {
      const path = join(current, entry.name);
      if (entry.name.toLowerCase() === ".git") {
        if (current !== folder) found.push(relative(folder, path));
      } else if (entry.isDirectory()) await walk(path);
    }
  };
  await walk(folder);
  if ((await kindOf(join(folder, ".git", "modules"))) !== "missing") found.push(".git/modules");
  return found.sort();
}

async function linkedWorktrees(target: Target): Promise<string[]> {
  const listed = await inTarget(target, ["worktree", "list", "--porcelain", "-z"]);
  const paths = listed.split("\0").filter((field) => field.startsWith("worktree "));
  return paths.slice(1).map((field) => field.slice("worktree ".length));
}

/** The object folders that `objects` borrows from, directly or through another. */
async function borrowed(objects: string, seen = new Set<string>()): Promise<string[]> {
  const text = await ifThere(readFile(join(objects, "info", "alternates"), "utf8"));
  const entries = alternateEntries(text ?? "");
  if (entries === undefined) throw new Error(`${objects}/info/alternates cannot be read`);
  for (const entry of entries) {
    const path = await realOf(resolve(objects, entry));
    if (seen.has(path)) continue;
    seen.add(path);
    await borrowed(path, seen);
  }
  return [...seen];
}

async function commonDir(cwd: string): Promise<string | undefined> {
  if ((await kindOf(await realOf(cwd))) !== "folder") return undefined;
  const dotGit = join(cwd, ".git");
  const gitDir = (await kindOf(dotGit)) !== "missing" ? dotGit : (await kindOf(join(cwd, "HEAD"))) !== "missing" ? cwd : undefined;
  if (gitDir === undefined) return undefined;
  // the git folder is named: a discovery would refuse a bare one under `safe.bareRepository=explicit`
  const result = await git([...SAFE, `--git-dir=${gitDir}`, "rev-parse", "--path-format=absolute", "--git-common-dir"], cwd);
  if (result.code !== 0) throw new Error(`the repository ${cwd} cannot be read: ${gitFailure(result)}`);
  return result.stdout.trim();
}

/** Why `origin` or the current checkout depends on the named folder, so that its answers prove nothing. */
async function dependence(target: Target): Promise<string[]> {
  const { root, folder } = target;
  const reasons: string[] = [];
  const borrows = async (common: string): Promise<boolean> => {
    for (const objects of await borrowed(join(common, "objects"))) {
      if (await isWithin(objects, folder)) return true;
    }
    return false;
  };
  const own = await commonDir(root);
  if (own === undefined) throw new Error("the git folder of the current checkout is not found");
  if (await borrows(own)) reasons.push("the current checkout borrows its objects from the folder (objects/info/alternates)");
  const url = await git([...SAFE, "remote", "get-url", "origin"], root);
  const path = url.code === 0 ? localRemotePath(url.stdout.replace(/\n$/, ""), process.env["HOME"]) : undefined;
  if (path === undefined) return reasons;
  if (path.startsWith("~")) throw new Error(`the home folder that origin names is not known: ${path}`);
  for (const candidate of [resolve(root, path), `${resolve(root, path)}.git`]) {
    const common = await commonDir(candidate);
    if ((await isWithin(candidate, folder)) || (common !== undefined && (await isWithin(common, folder)))) reasons.push("origin is, or lies inside, the folder");
    else if (common !== undefined && (await borrows(common))) reasons.push("origin borrows its objects from the folder (objects/info/alternates)");
  }
  return reasons;
}

/** `commits` but for the copies of discarded files: one that no ref names any more was deleted by a person, or as the oldest of its story. */
async function withoutCopies(target: Target, commits: readonly string[]): Promise<string[]> {
  const copies = new Set<string>();
  for (let from = 0; from < commits.length; from += SOME) {
    const found = await inTarget(target, ["rev-list", "--no-walk", "--fixed-strings", `--committer=<${COPY_EMAIL}>`, ...commits.slice(from, from + SOME), "--"]);
    for (const commit of found.split("\n")) copies.add(commit);
  }
  return commits.filter((commit) => !copies.has(commit));
}

async function remoteFacts(target: Target): Promise<{ readonly unheld: string[]; readonly remoteUnusable: string | null }> {
  const unusable = await dependence(target);
  const signal = new AbortController().signal;
  const listed = await git(["ls-remote", "origin"], target.root, { GIT_TERMINAL_PROMPT: "0" }, Date.now() + REMOTE_MS, "utf8", signal);
  if (listed.code !== 0) return { unheld: [], remoteUnusable: [...unusable, `origin gives no answer: ${gitFailure(listed)}`].join("; ") };
  const remote = remoteRefs(listed.stdout);
  let held = new Set<string>();
  if (remote.tips.length > 0) {
    const known = await git([...SAFE, "rev-list", "--ignore-missing", ...remote.tips, "--"], target.root, LOCAL_ENV);
    if (known.code !== 0) throw new Error(`the history of origin cannot be listed: ${gitFailure(known)}`);
    held = new Set(known.stdout.split("\n"));
  }
  if ((await kindOf(join(target.folder, ".git", "info", "grafts"))) !== "missing") throw new Error("a grafts file may hide commits");
  const refs = localRefs(await inTarget(target, ["for-each-ref", "--format=%(objectname) %(objecttype) %(refname)"]));
  const reachable = await inTarget(target, ["rev-list", "--all", "--reflog", "HEAD", "--"]);
  const lost = await inTarget(target, ["fsck", "--unreachable", "--no-reflogs", "--no-progress"]);
  const unheld = unheldWork(refs, [...reachable.split("\n"), ...(await withoutCopies(target, unreachableCommits(lost)))], held, remote);
  if (unheld.length > 0 && remote.tips.some((tip) => !held.has(tip))) unusable.push("a tip of origin is not in the current checkout: run git fetch");
  return { unheld, remoteUnusable: unusable.length === 0 ? null : unusable.join("; ") };
}

async function leftovers(folder: string): Promise<string[]> {
  const found: string[] = [];
  const walk = async (path: string): Promise<void> => {
    const kind = await kindOf(path);
    if (kind === "missing") return;
    if (kind !== "folder") found.push(relative(folder, path));
    else for (const name of await readdir(path)) await walk(join(path, name));
  };
  await walk(join(folder, ".fx", "torn"));
  await walk(join(folder, ".fx", "discarded"));
  if ((await kindOf(join(folder, ".fx", "sync"))) !== "missing") found.push(".fx/sync");
  return found;
}

/** The registered commands that live; `listCommands` would remove the files of the dead. */
async function aliveCommands(folder: string): Promise<string[]> {
  const commands = join(folder, ".fx", "scheduler", "commands");
  const names = (await ifThere(readdir(commands))) ?? [];
  const unknown: string[] = [];
  const entries: { pid: number; command: string; start?: string }[] = [];
  for (const name of names.filter((item) => item.endsWith(".json"))) {
    const path = join(commands, name);
    const text = (await ifThere(lstat(path)))?.isFile() === true ? await ifThere(readFile(path, "utf8")) : undefined;
    const pid = Number(name.slice(0, -".json".length));
    // an empty file is a command that is starting
    const entry = text === "" && Number.isSafeInteger(pid) && pid > 0 ? { pid, command: "a command that starts" } : parseCommandEntry(text ?? "");
    if (entry === undefined) unknown.push(`the command file ${name}`);
    else entries.push(entry);
  }
  const living = await livingHolders(entries, processAlive, processFacts);
  return [...unknown, ...living.map((entry) => `${entry.command} (pid ${String(entry.pid)})`)];
}

async function aliveWork(folder: string): Promise<string[]> {
  const live = await readLiveRuns(folder);
  const runs = live.runs
    .filter((item) => item.state !== "dead")
    .map((item) => `the run ${item.run.name} (${item.run.target}, pid ${String(item.run.pid)})`);
  const alive = [...runs, ...live.problems.map((item) => item.message), ...(await aliveCommands(folder))];
  if ((await kindOf(join(folder, ".fx", "scheduler", "lease.json"))) === "missing") return alive;
  const lease = await readLease(folder);
  if (lease.kind === "live") alive.push(`the lease of the scheduler of pid ${String(lease.pid)}`);
  if (lease.kind === "unsafe") alive.push(...lease.problems.map((item) => item.message));
  return alive;
}

async function copyState(source: string, copy: string): Promise<"none" | "same" | "other"> {
  const kind = await kindOf(copy);
  if (kind === "missing") return "none";
  return kind === "other" && (await readFile(source)).equals(await readFile(copy)) ? "same" : "other";
}

async function rawFacts(target: Target): Promise<Pick<CheckoutFacts, "raw" | "strangeRaw">> {
  const raw = join(target.folder, RAW_DIR);
  for (const path of [join(target.folder, ".factory"), join(target.folder, ".factory", "state"), raw]) {
    const kind = await kindOf(path);
    if (kind === "missing") return { raw: [], strangeRaw: [] };
    if (kind !== "folder") return { raw: [], strangeRaw: [`${relative(target.folder, path)}, which is not a folder`] };
  }
  const entries = await readdir(raw, { withFileTypes: true });
  const names = entries.filter((entry) => entry.isFile() && isRawName(entry.name)).map((entry) => entry.name).sort();
  const expired = new Set(oldOutputs(names, new Date().toISOString()));
  const outputs: CheckoutFacts["raw"][number][] = [];
  for (const name of names) {
    const copy = target.destination === undefined ? "none" : await copyState(join(raw, name), join(target.destination, name));
    outputs.push({ name, expired: expired.has(name), copy });
  }
  return { raw: outputs, strangeRaw: entries.map((entry) => entry.name).filter((name) => !names.includes(name)) };
}

async function factsOf(target: Target, stage: CheckoutFacts["stage"]): Promise<CheckoutFacts> {
  const failed: string[] = [];
  const check = async <T>(what: string, fallback: T, run: () => Promise<T>): Promise<T> => {
    try {
      return await run();
    } catch (error) {
      failed.push(`${what}: ${messageOf(error)}`);
      return fallback;
    }
  };
  const none: string[] = [];
  const nested = await check("nested git entries", none, () => nestedEntries(target.folder));
  // `dirty`: git would otherwise run inside a submodule, under that submodule's configuration
  const status = await check("the status", { modified: none, ignored: none }, async () => {
    // the raw outputs are judged on their own
    const skipped = (path: string): boolean => isExempt(path) || `${path}/` === RAW_DIR;
    const found = await contentStatus((args, env) => runInTarget(target, args, env, "latin1"), target.folder, ["--ignored=matching", "--ignore-submodules=dirty"], skipped);
    return statusFacts(found.status);
  });
  const hiddenEdits = await check("the index marks", none, async () => {
    const { skipped, assumed } = markedEntries(await inTarget(target, ["ls-files", "-v", "-z"]));
    return [...skipped, ...assumed];
  });
  const submodules = await check("the submodules", none, async () => submoduleEntries(await inTarget(target, ["ls-files", "-s", "-z"])));
  const stashes = await check("the stash", none, async () => (await inTarget(target, ["stash", "list", "--no-show-signature", "--format=%gd"])).split("\n").filter((line) => line !== ""));
  const worktrees = await check("the worktrees", none, () => linkedWorktrees(target));
  const remote = await check("the remote", { unheld: none, remoteUnusable: null }, () => remoteFacts(target));
  const saved = await check("the unsaved records", none, () => leftovers(target.folder));
  const alive = await check("the live work", none, () => aliveWork(target.folder));
  const raw = await check("the raw outputs", { raw: [], strangeRaw: none }, () => rawFacts(target));
  return {
    stage,
    ...status,
    hiddenEdits,
    nested: [...submodules, ...nested],
    stashes,
    linkedWorktrees: worktrees,
    ...remote,
    leftovers: saved,
    alive,
    ...raw,
    rawTo: target.destination !== undefined,
    failed,
  };
}

/** The regular files older than 30 days in each marked folder directly under `rawTo`; no link is followed. */
async function oldCopies(rawTo: string): Promise<string[]> {
  const found: string[] = [];
  const at = new Date().toISOString();
  for (const folder of (await ifThere(readdir(rawTo, { withFileTypes: true }))) ?? []) {
    if (!folder.isDirectory()) continue;
    const path = join(rawTo, folder.name);
    // a folder of another user that cannot be read is not ours
    const entries = await readdir(path, { withFileTypes: true }).catch(() => []);
    if (!entries.some((entry) => entry.name === MARK && entry.isFile())) continue;
    const files = entries.filter((entry) => entry.isFile()).map((entry) => entry.name);
    found.push(...oldOutputs(files, at).map((name) => join(path, name)));
  }
  return found.sort();
}

/** Removes the old copies, each judged again just before: a folder may have become a link since it was listed. */
async function removeOldCopies(paths: readonly string[]): Promise<{ readonly oldCopies: string[]; readonly oldCopiesLeft: string[] }> {
  const oldCopies: string[] = [];
  const oldCopiesLeft: string[] = [];
  for (const path of paths) {
    try {
      const folder = dirname(path);
      const ours = (await kindOf(folder)) === "folder" && (await ifThere(lstat(join(folder, MARK))))?.isFile() === true && (await ifThere(lstat(path)))?.isFile() === true;
      if (ours) await unlink(path);
      (ours ? oldCopies : oldCopiesLeft).push(path);
    } catch {
      oldCopiesLeft.push(path);
    }
  }
  return { oldCopies, oldCopiesLeft };
}

/** Copies each output with mode 0600 and reads it back; a copy that did not end well is removed. */
async function copyOutputs(target: Target, destination: string, names: readonly string[]): Promise<void> {
  if ((await kindOf(destination)) === "missing") {
    await mkdir(dirname(destination), { recursive: true });
    await mkdir(destination, { mode: 0o700 });
    await chmod(destination, 0o700);
    await writeFile(join(destination, MARK), "", { mode: 0o600, flag: "wx" });
  }
  for (const name of names) {
    const source = join(target.folder, RAW_DIR, name);
    const copy = join(destination, name);
    const state = await copyState(source, copy);
    if (state === "other") throw new Error(`the destination holds other bytes under ${name}`);
    if (state === "none") {
      try {
        await writeFile(copy, await readFile(source), { mode: 0o600, flag: "wx" });
      } catch (error) {
        if (codeOf(error) !== "EEXIST") await rm(copy, { force: true });
        throw error;
      }
    }
    await chmod(copy, 0o600);
    if ((await copyState(source, copy)) !== "same") throw new Error(`the copy of ${name} differs from the output`);
  }
}

/** `fx clean checkout <folder> [--raw-to <d>] [--apply]`, run from the checkout of `cwd`, its paths read from `from` (REQ-080/S-2). */
export async function cleanCheckout(cwd: string, from: string, args: CheckoutArgs): Promise<CheckoutOutcome> {
  const stopped = (code: string, message: string, plan?: CheckoutPlan): CheckoutOutcome => ({ plan, removed: false, problems: [{ code, message }] });
  const given = resolve(from, args.folder);
  const rawTo = args.rawTo === undefined ? undefined : resolve(from, args.rawTo);
  const folder = (await kindOf(given)) === "link" ? given : await realOf(given);
  const target: Target = {
    root: await mainCheckout(cwd),
    folder,
    rawTo,
    destination: rawTo === undefined ? undefined : join(rawTo, basename(folder)),
  };
  const refused = await refusalOf(cwd, target);
  if (refused !== undefined) return stopped("CLEAN_CHECKOUT_REFUSED", `${folder}: ${refused}`);

  const facts = await factsOf(target, "first");
  const plan: CheckoutPlan = {
    folder,
    reasons: keptReasons(facts),
    copies: target.destination === undefined ? [] : facts.raw.filter((item) => !item.expired).map((item) => item.name),
    destination: target.destination,
    oldCopies: rawTo === undefined ? [] : await oldCopies(rawTo),
  };
  if (!args.apply || plan.reasons.length > 0) return { plan, removed: false, problems: [] };

  if (target.destination !== undefined && plan.copies.length > 0) {
    try {
      await copyOutputs(target, target.destination, plan.copies);
    } catch (error) {
      return stopped("CLEAN_CHECKOUT_COPY", `nothing of the checkout is removed: ${messageOf(error)}`, plan);
    }
  }
  const refusedNow = await refusalOf(cwd, target);
  if (refusedNow !== undefined) return stopped("CLEAN_CHECKOUT_REFUSED", `${folder}: ${refusedNow}`);
  const reasons = keptReasons(await factsOf(target, "before-removal"));
  if (reasons.length > 0) return { plan: { ...plan, reasons }, removed: false, problems: [] };

  try {
    await rm(folder, { recursive: true });
    // fails on a folder that is in use, which stays
    await rmdir(`${folder}.worktrees`).catch(() => undefined);
  } catch (error) {
    return stopped("CLEAN_CHECKOUT_FAILED", messageOf(error), plan);
  }
  return { plan: { ...plan, ...(await removeOldCopies(plan.oldCopies)) }, removed: true, problems: [] };
}
