import { readdir, readFile, realpath } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { nodeFs } from "../cli/node-fs.ts";
import { readLiveRuns } from "../engine/live-files.ts";
import { git, gitFailure, gitOk, holdingWorktreeList, LIST_LOCK_HELD, type GitResult, type LockedGit } from "../git/git.ts";
import { landedMerge, type MergeCommit } from "../story/adopt.ts";
import {
  blockedRemoval,
  branchParts,
  cleanItems,
  FILTER_KEYS,
  filtersOff,
  indexEntries,
  isExempt,
  joinStatus,
  keptWorktree,
  lateKeeps,
  liveRefusal,
  nestedKeeps,
  operationBranches,
  parseWorktrees,
  remoteCommit,
  stateKeeps,
  type BranchFacts,
  type CleanFacts,
  type CleanItem,
  type CleanProblem,
  type ListedWorktree,
  type WorktreeFacts,
} from "../story/clean.ts";
import { readLoopConfig } from "../story/config.ts";
import { gitSafetyArgs } from "../story/worktree-git.ts";
import { compareWithDisk } from "./clean-disk.ts";

const REMOTE_MS = 60_000;
/** Git's own view of the objects, with no index of the repository written and no hook, monitor or lfs filter run. */
const SAFE = ["--no-optional-locks", "--no-replace-objects", ...gitSafetyArgs("/dev/null")];

export interface CleanOutcome {
  readonly items: readonly CleanItem[];
  readonly problems: readonly CleanProblem[];
}

const refused = (code: string, message: string): CleanOutcome => ({ items: [], problems: [{ code, message }] });

async function listWorktrees(root: string): Promise<ListedWorktree[]> {
  const listed = await git([...SAFE, "worktree", "list", "--porcelain", "-z"], root);
  if (listed.code !== 0) throw new Error(`the worktrees cannot be listed: ${gitFailure(listed)}`);
  return parseWorktrees(listed.stdout);
}

/** The main checkout of the repository of `cwd`. */
export async function mainCheckout(cwd: string): Promise<string> {
  return (await listWorktrees(cwd))[0]?.path ?? cwd;
}

/** The commit of the main branch on `origin`, which the repository must have; nothing is fetched. */
async function remoteMain(root: string, branch: string): Promise<{ readonly commit: string } | CleanOutcome> {
  const signal = new AbortController().signal;
  const listed = await git(["ls-remote", "origin", `refs/heads/${branch}`], root, { GIT_TERMINAL_PROMPT: "0" }, Date.now() + REMOTE_MS, "utf8", signal);
  const commit = listed.code === 0 ? remoteCommit(listed.stdout, branch) : undefined;
  if (commit === undefined) {
    const why = listed.code === 0 ? listed.stderr.trim() || "no such branch" : gitFailure(listed);
    return refused("CLEAN_REMOTE_UNKNOWN", `origin does not give the commit of ${branch}: ${why}`);
  }
  const known = await git([...SAFE, "cat-file", "-e", `${commit}^{commit}`], root, { GIT_NO_LAZY_FETCH: "1" });
  if (known.code !== 0) return refused("CLEAN_REMOTE_UNFETCHED", `the commit ${commit} of origin/${branch} is not in this repository: run git fetch`);
  return { commit };
}

async function isAncestor(root: string, commit: string, of: string): Promise<boolean> {
  return (await git([...SAFE, "merge-base", "--is-ancestor", commit, of], root)).code === 0;
}

async function branchFacts(root: string, main: string): Promise<BranchFacts[]> {
  const log = await gitOk([...SAFE, "log", "--no-show-signature", "--merges", "--format=%P%x09%s", main], root);
  const merges: MergeCommit[] = log.split("\n").map((line) => {
    const [parents = "", subject = ""] = line.split("\t");
    return { parents: parents.split(" "), subject };
  });
  const refs = await gitOk([...SAFE, "for-each-ref", "--format=%(refname) %(objectname)", "refs/heads/fx/"], root);
  const found: BranchFacts[] = [];
  for (const line of refs.split("\n")) {
    const [ref = "", tip = ""] = line.split(" ");
    const name = ref.replace(/^refs\/heads\//, "");
    const parts = branchParts(name);
    if (parts === undefined) continue;
    found.push({
      name,
      tip,
      landed: parts.story !== undefined && landedMerge(merges, `${parts.request}/${parts.story}`, tip),
      inMain: await isAncestor(root, tip, main),
      requestLanded: merges.some((merge) => merge.subject.startsWith(`land(${parts.request}/`)),
    });
  }
  return found;
}

/** Every `.git` entry below the root of the worktree, and the folders that hide theirs; links are not followed. */
async function nestedEntries(worktree: string): Promise<{ readonly entries: string[]; readonly unreadable: string[] }> {
  const entries: string[] = [];
  const unreadable: string[] = [];
  const walk = async (folder: string): Promise<void> => {
    const listed = await readdir(folder, { withFileTypes: true }).catch(() => null);
    if (listed === null) {
      unreadable.push(relative(worktree, folder) || ".");
      return;
    }
    for (const entry of listed) {
      const path = join(folder, entry.name);
      if (entry.name.toLowerCase() === ".git") {
        if (folder !== worktree) entries.push(relative(worktree, path));
      } else if (entry.isDirectory()) await walk(path);
    }
  };
  await walk(worktree);
  return { entries: entries.sort(), unreadable: unreadable.sort() };
}

/** Git on an examined checkout; its output holds the bytes, one character each. */
export type ExaminedGit = (args: readonly string[], env: Readonly<Record<string, string>>) => Promise<GitResult>;

const decoded = (bytes: string): string => Buffer.from(bytes, "latin1").toString("utf8");

/** The text of the bytes; throws when they are not UTF-8, as such a name cannot be passed to git. */
const exact = (bytes: string): string => new TextDecoder("utf-8", { fatal: true }).decode(Buffer.from(bytes, "latin1"));

/** The settings that turn off every filter that the configuration of the examined checkout names. */
export async function filterSettings(run: ExaminedGit): Promise<Record<string, string>> {
  const listed = await run(FILTER_KEYS, {});
  // exit code 1 with no output: no key matches
  if (listed.code !== 0 && !(listed.code === 1 && listed.stdout === "" && listed.stderr === "")) throw new Error(`git config failed: ${decoded(gitFailure(listed))}`);
  // a name that cannot be passed back throws: a doubt keeps
  return filtersOff(exact(listed.stdout), Number(process.env["GIT_CONFIG_COUNT"] ?? 0));
}

/**
 * What the content of `folder` holds beside its index and `HEAD` (REQ-080): `git status`, which tells what the index
 * changes, joined with a comparison of the files on the disk, which no setting of the repository can blind. Every filter
 * is off, so none runs or hides an edit.
 */
export async function contentStatus(run: ExaminedGit, folder: string, options: readonly string[], skipped: (path: string) => boolean): Promise<{ readonly status: string; readonly stage: string }> {
  const env = await filterSettings(run);
  const read = async (args: readonly string[], more: Readonly<Record<string, string>> = {}): Promise<string> => {
    const result = await run(args, { ...env, ...more });
    if (result.code !== 0) throw new Error(`git ${args[0] ?? ""} failed: ${decoded(gitFailure(result))}`);
    return result.stdout;
  };
  const status = await read(["status", "--porcelain=v1", "-z", "--untracked-files=all", ...options]);
  const stage = await read(["ls-files", "-s", "-z"]);
  const disk = await compareWithDisk(folder, indexEntries(stage), skipped, async (entry) => {
    let path: string;
    try {
      path = exact(entry.path);
    } catch {
      return undefined;
    }
    return Buffer.from(await read(["cat-file", "--filters", `--path=${path}`, entry.blob], { GIT_NO_LAZY_FETCH: "1" }), "latin1");
  });
  return { status: decoded(joinStatus(status, disk.changed, disk.extra)), stage: decoded(stage) };
}

const inWorktree =
  (worktree: string): ExaminedGit =>
  (args, env) =>
    git([...SAFE, ...args], worktree, env, undefined, "latin1");

/** What the files and the index of the worktree keep; a check that cannot be made keeps. */
async function contentKeeps(worktree: string): Promise<string[]> {
  const nested = await nestedEntries(worktree);
  const found = nestedKeeps(nested.entries, nested.unreadable);
  // git refuses to run in a worktree with a nested repository
  if (found.length > 0) return found;
  try {
    const { status, stage } = await contentStatus(inWorktree(worktree), worktree, ["--ignored=traditional", "--ignore-submodules=none"], isExempt);
    return stateKeeps({ status, stage, marks: await gitOk([...SAFE, "ls-files", "-v", "-z"], worktree) });
  } catch (error) {
    return [`it cannot be checked: ${error instanceof Error ? error.message : String(error)}`];
  }
}

/** The name under which the main repository holds the worktree at `path`. */
async function worktreeId(common: string, path: string): Promise<string | undefined> {
  for (const id of await readdir(join(common, "worktrees")).catch(() => [])) {
    const pointer = await readFile(join(common, "worktrees", id, "gitdir"), "utf8").catch(() => "");
    if (dirname(pointer.trim()) === path) return id;
  }
  return undefined;
}

/** The commits that the reflog of the worktree's `HEAD` names and that neither `main` nor a local branch holds; undefined when unread. */
async function reflogOnly(root: string, id: string, main: string): Promise<string[] | undefined> {
  const log = await git([...SAFE, "log", "--no-show-signature", "--walk-reflogs", "--format=%H", `worktrees/${id}/HEAD`, "--"], root);
  if (log.code !== 0) return undefined;
  const named = [...new Set(log.stdout.split("\n").filter((line) => line !== ""))];
  if (named.length === 0) return [];
  const unheld = await git([...SAFE, "rev-list", ...named, "--not", main, "--branches", "--"], root);
  if (unheld.code !== 0) return undefined;
  const commits = new Set(unheld.stdout.split("\n"));
  return named.filter((commit) => commits.has(commit));
}

const OPERATION_FILES = ["rebase-merge/head-name", "rebase-merge/update-refs", "rebase-apply/head-name", "BISECT_START"];

/** The branches that a rebase or a bisect holds, from the git folder of one worktree. */
async function inUse(gitDir: string): Promise<string[]> {
  const read = (file: string): Promise<string> =>
    readFile(join(gitDir, file), "utf8").catch((error: unknown) => {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return "";
      throw error;
    });
  return operationBranches(await Promise.all(OPERATION_FILES.map(read)));
}

const realOf = (path: string): Promise<string> => realpath(path).catch(() => path);

/** The facts of a linked worktree; one outside the worktrees folder is only asked which branches it holds. */
async function linkedFacts(root: string, common: string, main: string, item: ListedWorktree): Promise<WorktreeFacts> {
  const own = `${await realOf(root)}.worktrees`;
  const underWorktrees = (await realOf(item.path)).startsWith(`${await realOf(own)}/`);
  const id = await worktreeId(common, item.path);
  const held = id === undefined ? [] : await inUse(join(common, "worktrees", id));
  const base = { path: item.path, branch: item.branch, underWorktrees, inUse: held };
  if (!underWorktrees) return { ...base, headInMain: false, keeps: [], reflogOnly: [] };
  const aside = id === undefined ? undefined : await reflogOnly(root, id, main);
  const keeps = [
    ...(item.locked ? ["a lock of git"] : []),
    ...(held.length > 0 ? [`a rebase or a bisect of ${held.join(", ")} is under way`] : []),
    ...(aside === undefined ? ["its reflog cannot be read"] : []),
    ...(await contentKeeps(item.path)),
  ];
  const headInMain = item.head !== undefined && (await isAncestor(root, item.head, main));
  return { ...base, headInMain, keeps, reflogOnly: aside ?? [] };
}

async function commonDir(root: string): Promise<string> {
  return gitOk([...SAFE, "rev-parse", "--path-format=absolute", "--git-common-dir"], root);
}

async function worktreeFacts(root: string, main: string): Promise<WorktreeFacts[]> {
  const [first, ...linked] = await listWorktrees(root);
  const common = await commonDir(root);
  const facts: WorktreeFacts[] = [];
  if (first !== undefined) facts.push({ path: first.path, branch: first.branch, headInMain: false, underWorktrees: false, keeps: [], reflogOnly: [], inUse: await inUse(common) });
  for (const item of linked) facts.push(await linkedFacts(root, common, main, item));
  return facts;
}

/** Whether any worktree holds the branch now, by its head or by a rebase or a bisect. */
async function isHeld(root: string, name: string): Promise<boolean> {
  if ((await listWorktrees(root)).some((worktree) => worktree.branch === name)) return true;
  const common = await commonDir(root);
  const ids = await readdir(join(common, "worktrees")).catch(() => []);
  for (const gitDir of [common, ...ids.map((id) => join(common, "worktrees", id))]) {
    if ((await inUse(gitDir)).includes(name)) return true;
  }
  return false;
}

/** How the removal of a worktree ended: it is kept for what it holds now, or git ran and may have refused. */
type Removal = { readonly kept: CleanItem } | { readonly refusal: string | undefined };

/** Checks the worktree once more, as its files may have changed since it was listed, then removes it. */
async function removeIfStillClean(root: string, main: string, judged: WorktreeFacts, locked: LockedGit): Promise<Removal> {
  const listed = (await listWorktrees(root)).find((worktree) => worktree.path === judged.path);
  const now = listed === undefined ? undefined : await linkedFacts(root, await commonDir(root), main, listed);
  const keeps = lateKeeps(judged, now);
  if (keeps.length > 0) return { kept: keptWorktree(now ?? judged, keeps) };
  // git compares the files once more to remove a worktree: with the same filters off
  const result = await locked([...SAFE, "worktree", "remove", "--", judged.path], await filterSettings(inWorktree(judged.path)));
  return { refusal: result.code === 0 ? undefined : gitFailure(result) };
}

/** Removes what `items` marks, the worktrees first; returns the items as they turned out and a problem per removal that git refuses. */
async function remove(root: string, main: string, facts: CleanFacts, items: readonly CleanItem[], waitMs: number | undefined): Promise<CleanOutcome> {
  const done: CleanItem[] = [];
  const problems: CleanProblem[] = [];
  const held = new Set<string>();
  const left = new Set(facts.branches.map((branch) => branch.name));
  const failed = (name: string, why: string): void => {
    problems.push({ code: "CLEAN_FAILED", message: `${name} was not removed: ${why.trim()}` });
  };
  for (const item of items) {
    if (item.kind === "worktree") {
      const judged = facts.worktrees.find((worktree) => worktree.path === item.name);
      if (!item.remove || judged === undefined) {
        done.push(item);
        continue;
      }
      // One hold of the lock of the list: no wait for it stands between the check and the removal.
      const removal = (await holdingWorktreeList(root, (locked) => removeIfStillClean(root, main, judged, locked), waitMs)) ?? { refusal: LIST_LOCK_HELD };
      const kept = "kept" in removal ? removal.kept : undefined;
      const refusal = "refusal" in removal ? removal.refusal : undefined;
      done.push(kept ?? item);
      if (refusal !== undefined) failed(item.name, refusal);
      if ((kept !== undefined || refusal !== undefined) && judged.branch !== null) held.add(judged.branch);
      continue;
    }
    const tip = facts.branches.find((branch) => branch.name === item.name)?.tip;
    if (!item.remove || tip === undefined) {
      done.push(item);
      continue;
    }
    const blocked = blockedRemoval(item.name, { held, branches: left });
    if (blocked !== undefined) {
      done.push({ ...item, remove: false, reason: blocked });
      continue;
    }
    done.push(item);
    // `update-ref` would delete a branch that a worktree took meanwhile
    if (await isHeld(root, item.name)) {
      failed(item.name, "a worktree holds it");
      continue;
    }
    const result = await git([...SAFE, "update-ref", "--no-deref", "-d", `refs/heads/${item.name}`, tip], root);
    if (result.code === 0) left.delete(item.name);
    else failed(item.name, gitFailure(result));
  }
  return { items: done, problems };
}

/** `fx clean [--apply]` in the main checkout of `cwd`: lists what a merged request left, then removes it (REQ-080/S-1). */
export async function clean(cwd: string, apply: boolean, lockWaitMs?: number): Promise<CleanOutcome> {
  const root = await mainCheckout(cwd);
  if (apply) {
    const live = await readLiveRuns(root);
    const problems = liveRefusal(live.runs, live.problems);
    if (problems.length > 0) return { items: [], problems };
  }
  const config = readLoopConfig((await nodeFs.readText(join(root, ".factory", "project.yaml"))) ?? "");
  const remote = await remoteMain(root, config.mainBranch);
  if (!("commit" in remote)) return remote;
  const facts: CleanFacts = { branches: await branchFacts(root, remote.commit), worktrees: await worktreeFacts(root, remote.commit) };
  const items = cleanItems(facts);
  return apply ? remove(root, remote.commit, facts, items, lockWaitMs) : { items, problems: [] };
}
