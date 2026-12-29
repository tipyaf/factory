import { readdir, readFile, realpath } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { nodeFs } from "../cli/node-fs.ts";
import { readLiveRuns } from "../engine/live-files.ts";
import { git, gitOk } from "../git/git.ts";
import { landedMerge, type MergeCommit } from "../story/adopt.ts";
import {
  blockedRemoval,
  branchParts,
  cleanItems,
  liveRefusal,
  nestedKeeps,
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

const REMOTE_MS = 60_000;
/** Git's own view of the objects, with no index written and no hook, monitor or lfs filter run. */
const SAFE = ["--no-optional-locks", "--no-replace-objects", ...gitSafetyArgs("/dev/null")];

export interface CleanOutcome {
  readonly items: readonly CleanItem[];
  readonly problems: readonly CleanProblem[];
}

const refused = (code: string, message: string): CleanOutcome => ({ items: [], problems: [{ code, message }] });

async function listWorktrees(root: string): Promise<ListedWorktree[]> {
  const listed = await git([...SAFE, "worktree", "list", "--porcelain", "-z"], root);
  if (listed.code !== 0) throw new Error(`the worktrees cannot be listed: ${listed.stderr.trim()}`);
  return parseWorktrees(listed.stdout);
}

/** The commit of the main branch on `origin`, which the repository must have; nothing is fetched. */
async function remoteMain(root: string, branch: string): Promise<{ readonly commit: string } | CleanOutcome> {
  const signal = new AbortController().signal;
  const listed = await git(["ls-remote", "origin", `refs/heads/${branch}`], root, { GIT_TERMINAL_PROMPT: "0" }, Date.now() + REMOTE_MS, "utf8", signal);
  const commit = listed.code === 0 ? remoteCommit(listed.stdout, branch) : undefined;
  if (commit === undefined) return refused("CLEAN_REMOTE_UNKNOWN", `origin does not give the commit of ${branch}: ${listed.stderr.trim() || "no such branch"}`);
  const known = await git([...SAFE, "cat-file", "-e", `${commit}^{commit}`], root, { GIT_NO_LAZY_FETCH: "1" });
  if (known.code !== 0) return refused("CLEAN_REMOTE_UNFETCHED", `the commit ${commit} of origin/${branch} is not in this repository: run git fetch`);
  return { commit };
}

async function isAncestor(root: string, commit: string, of: string): Promise<boolean> {
  return (await git([...SAFE, "merge-base", "--is-ancestor", commit, of], root)).code === 0;
}

async function branchFacts(root: string, main: string): Promise<BranchFacts[]> {
  const log = await gitOk([...SAFE, "log", "--merges", "--format=%P%x09%s", main], root);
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

/** What the files and the index of the worktree keep; a check that cannot be made keeps. */
async function contentKeeps(worktree: string): Promise<string[]> {
  const nested = await nestedEntries(worktree);
  const found = nestedKeeps(nested.entries, nested.unreadable);
  // git refuses to run in a worktree with a nested repository
  if (found.length > 0) return found;
  const read = async (args: readonly string[]): Promise<string> => {
    const result = await git([...SAFE, ...args], worktree);
    if (result.code !== 0) throw new Error(result.stderr.trim());
    return result.stdout;
  };
  try {
    return stateKeeps({
      status: await read(["status", "--porcelain=v1", "-z", "--untracked-files=all", "--ignored=traditional", "--ignore-submodules=none"]),
      marks: await read(["ls-files", "-v", "-z"]),
      stage: await read(["ls-files", "-s", "-z"]),
    });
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
async function reflogOnly(root: string, common: string, path: string, main: string): Promise<string[] | undefined> {
  const id = await worktreeId(common, path);
  if (id === undefined) return undefined;
  const log = await git([...SAFE, "log", "--walk-reflogs", "--format=%H", `worktrees/${id}/HEAD`, "--"], root);
  if (log.code !== 0) return undefined;
  const named = [...new Set(log.stdout.split("\n").filter((line) => line !== ""))];
  if (named.length === 0) return [];
  const unheld = await git([...SAFE, "rev-list", ...named, "--not", main, "--branches", "--"], root);
  if (unheld.code !== 0) return undefined;
  const commits = new Set(unheld.stdout.split("\n"));
  return named.filter((commit) => commits.has(commit));
}

async function worktreeFacts(root: string, main: string): Promise<WorktreeFacts[]> {
  const real = (path: string): Promise<string> => realpath(path).catch(() => path);
  const [first, ...linked] = await listWorktrees(root);
  const own = `${await real(root)}.worktrees`;
  const folder = `${await real(own)}/`;
  const common = await gitOk([...SAFE, "rev-parse", "--path-format=absolute", "--git-common-dir"], root);
  const facts: WorktreeFacts[] = [];
  if (first !== undefined) facts.push({ path: first.path, branch: first.branch, headInMain: false, underWorktrees: false, keeps: [], reflogOnly: [] });
  for (const item of linked) {
    const underWorktrees = (await real(item.path)).startsWith(folder);
    const base = { path: item.path, branch: item.branch, underWorktrees };
    if (!underWorktrees) {
      facts.push({ ...base, headInMain: false, keeps: [], reflogOnly: [] });
      continue;
    }
    const aside = await reflogOnly(root, common, item.path, main);
    const keeps = [
      ...(item.locked ? ["a lock of git"] : []),
      ...(aside === undefined ? ["its reflog cannot be read"] : []),
      ...(await contentKeeps(item.path)),
    ];
    const headInMain = item.head !== undefined && (await isAncestor(root, item.head, main));
    facts.push({ ...base, headInMain, keeps, reflogOnly: aside ?? [] });
  }
  return facts;
}

/** Removes what `items` marks, the worktrees first; a problem per removal that git refuses. */
async function remove(root: string, facts: CleanFacts, items: readonly CleanItem[]): Promise<CleanProblem[]> {
  const problems: CleanProblem[] = [];
  const held = new Set<string>();
  const left = new Set(facts.branches.map((branch) => branch.name));
  const failed = (name: string, why: string): void => {
    problems.push({ code: "CLEAN_FAILED", message: `${name} was not removed: ${why.trim()}` });
  };
  for (const item of items) {
    if (item.kind === "worktree") {
      const branch = facts.worktrees.find((worktree) => worktree.path === item.name)?.branch ?? null;
      const result = item.remove ? await git([...SAFE, "worktree", "remove", "--", item.name], root) : undefined;
      if (result !== undefined && result.code !== 0) {
        failed(item.name, result.stderr);
        if (branch !== null) held.add(branch);
      }
      continue;
    }
    const tip = facts.branches.find((branch) => branch.name === item.name)?.tip;
    if (!item.remove || tip === undefined || blockedRemoval(item.name, { held, branches: left })) continue;
    // `update-ref` would delete a branch that a worktree checked out meanwhile
    if ((await listWorktrees(root)).some((worktree) => worktree.branch === item.name)) {
      failed(item.name, "a worktree holds it");
      continue;
    }
    const result = await git([...SAFE, "update-ref", "--no-deref", "-d", `refs/heads/${item.name}`, tip], root);
    if (result.code === 0) left.delete(item.name);
    else failed(item.name, result.stderr);
  }
  return problems;
}

/** `fx clean [--apply]` in the main checkout of `cwd`: lists what a merged request left, then removes it (REQ-080/S-1). */
export async function clean(cwd: string, apply: boolean): Promise<CleanOutcome> {
  const root = (await listWorktrees(cwd))[0]?.path ?? cwd;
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
  return { items, problems: apply ? await remove(root, facts, items) : [] };
}
