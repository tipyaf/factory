/** What `fx clean` decides (REQ-080/S-1): what may go, what keeps a worktree, and what is printed. Pure. */

import type { LiveState } from "./live-run.ts";

export interface BranchFacts {
  readonly name: string;
  readonly tip: string;
  readonly landed: boolean;
  readonly inMain: boolean;
  readonly requestLanded: boolean;
}

export interface WorktreeFacts {
  readonly path: string;
  readonly branch: string | null;
  readonly headInMain: boolean;
  readonly underWorktrees: boolean;
  readonly keeps: readonly string[];
  readonly reflogOnly: readonly string[];
  /** Branches that a rebase or a bisect of this worktree holds while its head is detached. */
  readonly inUse?: readonly string[];
}

export interface CleanFacts {
  readonly branches: readonly BranchFacts[];
  readonly worktrees: readonly WorktreeFacts[];
}

export interface CleanItem {
  readonly kind: "worktree" | "story-branch" | "integration-branch";
  readonly name: string;
  readonly remove: boolean;
  readonly reason: string;
}

export interface CleanProblem {
  readonly code: string;
  readonly message: string;
}

export const USAGE = "usage: fx clean [--apply]\n";

const BRANCH = /^fx\/(REQ-\d+)\/(S-\d+|integration)$/;

export function parseArgs(args: readonly string[]): { readonly apply: boolean } | undefined {
  if (args.length === 0) return { apply: false };
  return args.length === 1 && args[0] === "--apply" ? { apply: true } : undefined;
}

/** `<target> [<option> <value>] [--apply]`, in any order; undefined on wrong usage. */
export function parseTargetArgs(args: readonly string[], option: string): { readonly target: string; readonly value: string | undefined; readonly apply: boolean } | undefined {
  let target: string | undefined;
  let value: string | undefined;
  let apply = false;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index] ?? "";
    if (arg === "--apply" && !apply) apply = true;
    else if (arg === option && value === undefined) {
      index += 1;
      value = args[index];
      if (value === undefined || value === "" || value.startsWith("-")) return undefined;
    } else if (target === undefined && arg !== "" && !arg.startsWith("-")) target = arg;
    else return undefined;
  }
  return target === undefined ? undefined : { target, value, apply };
}

/** The request and the story of a branch `fx clean` judges; `story` is undefined for an integration branch. */
export function branchParts(name: string): { readonly request: string; readonly story: string | undefined } | undefined {
  const [, request, last] = BRANCH.exec(name) ?? [];
  if (request === undefined || last === undefined) return undefined;
  return { request, story: last === "integration" ? undefined : last };
}

function folderRequest(path: string): string | undefined {
  return /^(REQ-\d+)(?:-.*)?$/.exec(path.slice(path.lastIndexOf("/") + 1))?.[1];
}

/** Why the worktrees that hold the branch keep it; undefined when none does. */
function heldBy(name: string, worktrees: readonly WorktreeFacts[]): string | undefined {
  const operation = worktrees.find((item) => item.inUse?.includes(name) === true);
  if (operation !== undefined) return `a rebase or a bisect in ${operation.path} holds it`;
  const holders = worktrees.filter((item) => item.branch === name);
  const outside = holders.find((item) => !item.underWorktrees);
  if (outside !== undefined) return `checked out in ${outside.path}, the main checkout or outside its worktrees folder`;
  const kept = holders.find((item) => item.keeps.length > 0);
  return kept === undefined ? undefined : `held by the worktree ${kept.path}, which is kept`;
}

function branchItem(facts: BranchFacts, story: boolean, worktrees: readonly WorktreeFacts[], storyStays: boolean): CleanItem {
  const item = (remove: boolean, reason: string): CleanItem => ({ kind: story ? "story-branch" : "integration-branch", name: facts.name, remove, reason });
  if (story && !facts.landed) return item(false, "the remote main branch has no landing merge of its tip");
  if (!story && !facts.inMain) return item(false, "the remote main branch does not hold its tip");
  if (!story && !facts.requestLanded) return item(false, "the remote main branch has no landing merge of its request");
  const held = heldBy(facts.name, worktrees);
  if (held !== undefined) return item(false, held);
  if (storyStays) return item(false, "a story branch of its request stays");
  return item(true, story ? "landed in the remote main branch" : "the remote main branch holds it");
}

const short = (commit: string): string => commit.slice(0, 12);

function worktreeItem(facts: WorktreeFacts, remove: boolean, why: string): CleanItem {
  const aside = facts.reflogOnly.length === 0 ? "" : `; only its reflog names ${facts.reflogOnly.map(short).join(", ")}`;
  return { kind: "worktree", name: facts.path, remove, reason: `${why}${aside}` };
}

/** The item of a worktree under the worktrees folder; undefined for one that is not listed. */
function judgeWorktree(facts: WorktreeFacts, branches: readonly CleanItem[]): CleanItem | undefined {
  const keeps = facts.keeps.join("; ");
  if (facts.branch !== null) {
    const held = branches.find((item) => item.name === facts.branch);
    if (held === undefined) return undefined;
    if (keeps !== "") return worktreeItem(facts, false, keeps);
    return worktreeItem(facts, held.remove, held.remove ? `its branch ${held.name} goes` : `its branch ${held.name} stays`);
  }
  const request = folderRequest(facts.path);
  const integration = branches.find((item) => item.name === `fx/${request ?? ""}/integration`);
  if (integration === undefined) return undefined;
  if (keeps !== "") return worktreeItem(facts, false, keeps);
  if (!facts.headInMain) return worktreeItem(facts, false, "the remote main branch does not hold its detached head");
  return worktreeItem(facts, integration.remove, integration.remove ? "its request is merged" : `the branch ${integration.name} stays`);
}

/** The worktrees first, then the story branches, then the integration branches: the order of the removal. */
export function cleanItems(facts: CleanFacts): CleanItem[] {
  const known = facts.branches.flatMap((branch) => {
    const parts = branchParts(branch.name);
    return parts === undefined ? [] : [{ branch, ...parts }];
  });
  const stories = known.filter((item) => item.story !== undefined);
  const storyItems = stories.map((item) => branchItem(item.branch, true, facts.worktrees, false));
  const staying = new Set(stories.filter((_, index) => storyItems[index]?.remove !== true).map((item) => item.request));
  const integrationItems = known
    .filter((item) => item.story === undefined)
    .map((item) => branchItem(item.branch, false, facts.worktrees, staying.has(item.request)));
  const branchItems = [...storyItems, ...integrationItems];
  const worktreeItems = facts.worktrees.filter((item) => item.underWorktrees).flatMap((item) => judgeWorktree(item, branchItems) ?? []);
  return [...worktreeItems, ...branchItems];
}

/** Why a branch stays although it was to go: its worktree was not removed, or a story branch of its request is still there. */
export function blockedRemoval(name: string, left: { readonly held: ReadonlySet<string>; readonly branches: ReadonlySet<string> }): string | undefined {
  if (left.held.has(name)) return "its worktree was not removed";
  const parts = branchParts(name);
  if (parts === undefined || parts.story !== undefined) return undefined;
  const storyStays = [...left.branches].some((other) => {
    const found = branchParts(other);
    return found?.request === parts.request && found.story !== undefined;
  });
  return storyStays ? "a story branch of its request stays" : undefined;
}

/** What keeps a worktree that was to go, judged again just before its removal; `now` is undefined when git no longer lists it. */
export function lateKeeps(judged: WorktreeFacts, now: WorktreeFacts | undefined): string[] {
  if (now === undefined) return ["it is no longer listed"];
  const moved = now.branch !== judged.branch || (now.branch === null && !now.headInMain);
  return [...now.keeps, ...(moved ? ["its head moved since it was listed"] : [])];
}

export function keptWorktree(facts: WorktreeFacts, keeps: readonly string[]): CleanItem {
  return worktreeItem(facts, false, keeps.join("; "));
}

/** The branches that the state files of a rebase or a bisect name. */
export function operationBranches(files: readonly string[]): string[] {
  const names = files.flatMap((text) => text.split("\n")).map((line) => line.trim().replace(/^refs\/heads\//, ""));
  return [...new Set(names.filter((name) => branchParts(name) !== undefined))];
}

export interface ListedWorktree {
  readonly path: string;
  readonly head: string | undefined;
  readonly branch: string | null;
  readonly locked: boolean;
}

/** The entries of `git worktree list --porcelain -z`; the main checkout is the first one. */
export function parseWorktrees(text: string): ListedWorktree[] {
  return text.split("\0\0").flatMap((block) => {
    const fields = block.split("\0");
    const value = (key: string): string | undefined => fields.find((field) => field.startsWith(`${key} `))?.slice(key.length + 1);
    const path = value("worktree");
    if (path === undefined) return [];
    const locked = fields.some((field) => field === "locked" || field.startsWith("locked "));
    return [{ path, head: value("HEAD"), branch: value("branch")?.replace(/^refs\/heads\//, "") ?? null, locked }];
  });
}

const EXEMPT: ReadonlySet<string> = new Set(["node_modules", ".vitest", ".fx"]);
const NAMED = 10;

function named(what: string, paths: readonly string[]): string[] {
  if (paths.length === 0) return [];
  const more = paths.length > NAMED ? ` and ${String(paths.length - NAMED)} more` : "";
  return [`${what} ${paths.slice(0, NAMED).join(", ")}${more}`];
}

export interface WorktreeState {
  /** `git status --porcelain=v1 -z -uall --ignored`. */
  readonly status: string;
  /** `git ls-files -v -z`. */
  readonly marks: string;
  /** `git ls-files -s -z`. */
  readonly stage: string;
}

/** The entries of `git status --porcelain=v1 -z`: the two letters and the path of each. */
export function statusEntries(status: string): { readonly code: string; readonly path: string }[] {
  const entries = status.split("\0").filter((entry) => entry !== "");
  const found: { code: string; path: string }[] = [];
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index] ?? "";
    const code = entry.slice(0, 2);
    found.push({ code, path: entry.slice(3) });
    // the old name of a rename or a copy is an entry of its own
    if (code.includes("R") || code.includes("C")) index += 1;
  }
  return found;
}

export const isExempt = (path: string): boolean => path.split("/").some((part) => EXEMPT.has(part));

/** The entries of `git ls-files -v -z` marked skip-worktree (`S`), then those marked assume-unchanged (a lower case tag). */
export function markedEntries(marks: string): { readonly skipped: string[]; readonly assumed: string[] } {
  const tagged = marks.split("\0").filter((entry) => entry !== "");
  return {
    skipped: tagged.filter((entry) => entry[0]?.toUpperCase() === "S").map((entry) => entry.slice(2)),
    assumed: tagged.filter((entry) => entry[0] !== entry[0]?.toUpperCase()).map((entry) => entry.slice(2)),
  };
}

/** The submodules of `git ls-files -s -z`. */
export function submoduleEntries(stage: string): string[] {
  return stage.split("\0").filter((entry) => entry.startsWith("160000 ")).map((entry) => entry.slice(entry.indexOf("\t") + 1));
}

/** Each thing in the files and the index of a worktree that its removal would lose. */
export function stateKeeps({ status, marks, stage }: WorktreeState): string[] {
  const entries = statusEntries(status);
  const paths = (wanted: (code: string) => boolean): string[] => entries.filter((entry) => wanted(entry.code)).map((entry) => entry.path);
  const { skipped, assumed } = markedEntries(marks);
  return [
    ...named("modified, compared with every filter off:", paths((code) => code !== "??" && code !== "!!")),
    ...named("untracked", paths((code) => code === "??")),
    ...named("ignored", paths((code) => code === "!!").filter((path) => !isExempt(path))),
    ...named("skip-worktree", skipped),
    ...named("assume-unchanged", assumed),
    ...named("submodule", submoduleEntries(stage)),
  ];
}

/** An entry of `git ls-files -s -z`. */
export interface IndexEntry {
  readonly mode: string;
  readonly blob: string;
  /** 0, or the side of a conflict that is not resolved. */
  readonly stage: number;
  readonly path: string;
}

export function indexEntries(listing: string): IndexEntry[] {
  return listing.split("\0").filter((line) => line !== "").map((line) => {
    const tab = line.indexOf("\t");
    const [mode = "", blob = "", stage = ""] = line.slice(0, tab).split(" ");
    return { mode, blob, stage: Number(stage), path: line.slice(tab + 1) };
  });
}

/** A file or a link on the disk: its path, what the file system knows it by, and how many names it has. */
export interface DiskFile {
  readonly path: string;
  readonly id: string;
  readonly links: number;
}

/**
 * The files that no entry of the index names. A file with one name that is the file of an entry is that entry, spelled
 * as a disk that ignores case or the form of accents allows; a second name of it (a hard link) is not.
 */
export function unlisted(files: readonly DiskFile[], names: ReadonlySet<string>, ids: ReadonlySet<string>): string[] {
  return files.filter((file) => !names.has(file.path) && !(file.links === 1 && ids.has(file.id))).map((file) => file.path);
}

/** The `-z` status of git with what the files on the disk add to it, each path once. */
export function joinStatus(status: string, changed: readonly string[], extra: readonly string[]): string {
  const entries = statusEntries(status);
  const listed = new Set(entries.map((entry) => entry.path));
  const folders = entries.filter((entry) => (entry.code === "??" || entry.code === "!!") && entry.path.endsWith("/")).map((entry) => entry.path);
  const added = [
    ...changed.filter((path) => !listed.has(path)).map((path) => ` M ${path}`),
    ...extra.filter((path) => !listed.has(path) && !folders.some((folder) => path.startsWith(folder))).map((path) => `?? ${path}`),
  ];
  return status + [...new Set(added)].map((entry) => `${entry}\0`).join("");
}

/** The `git config` arguments that list the keys of the filter drivers, of every scope. */
export const FILTER_KEYS: readonly string[] = ["config", "--null", "--name-only", "--get-regexp", "^filter\\."];

/**
 * The environment that turns off each driver of that listing, by its name, after the `given` settings the environment
 * already holds. A name may hold a `=`, which `-c` cannot pass; the settings of a calling `git -c` would win, so they go.
 */
export function filtersOff(listing: string, given: number): Record<string, string> {
  const from = "filter.".length;
  const names = listing.split("\0").flatMap((key) => (key.lastIndexOf(".") < from ? [] : [key.slice(from, key.lastIndexOf("."))]));
  const settings = [...new Set(names)].flatMap((name) => [["clean", ""], ["smudge", ""], ["process", ""], ["required", "false"]].map(([variable = "", value = ""]) => [`filter.${name}.${variable}`, value] as const));
  const env = Object.fromEntries(settings.flatMap(([key, value], at) => [[`GIT_CONFIG_KEY_${String(given + at)}`, key], [`GIT_CONFIG_VALUE_${String(given + at)}`, value]]));
  return { ...env, GIT_CONFIG_COUNT: String(given + settings.length), GIT_CONFIG_PARAMETERS: "" };
}

export function nestedKeeps(entries: readonly string[], unreadable: readonly string[]): string[] {
  const found = [...named("a .git entry below its root:", entries), ...named("folders that cannot be read:", unreadable)];
  return found.length === 0 ? [] : [...found, "its other files were not checked"];
}

/** The commit that `git ls-remote` gives for the branch itself; its patterns also match the end of longer names. */
export function remoteCommit(listing: string, branch: string): string | undefined {
  return listing
    .split("\n")
    .map((line) => line.split("\t"))
    .find(([, ref]) => ref === `refs/heads/${branch}`)?.[0];
}

/** `CLEAN_RUN_LIVE` while a run is alive or cannot be told, an unreadable live file included. */
export function liveRefusal(
  runs: readonly { readonly run: { readonly name: string }; readonly state: LiveState }[],
  unreadable: readonly { readonly message: string }[],
): CleanProblem[] {
  const found = [...runs.filter((item) => item.state !== "dead").map((item) => `the run ${item.run.name} is ${item.state === "alive" ? "alive" : "perhaps alive"}`), ...unreadable.map((item) => item.message)];
  return found.length === 0 ? [] : [{ code: "CLEAN_RUN_LIVE", message: `nothing is removed while a run goes on: ${found.join("; ")}` }];
}

/** A name of a file may hold a line break or a terminal sequence. */
export function printable(text: string): string {
  return text.replace(/\p{Cc}/gu, "?");
}

export function cleanLines(items: readonly CleanItem[], problems: readonly CleanProblem[], apply: boolean): string[] {
  const lines = [
    ...items.map((item) => `${item.remove ? "remove" : "keep"} ${item.kind} ${item.name} ${item.reason}`),
    ...problems.map((item) => `${item.code} ${item.message}`),
  ];
  if (!apply && problems.length === 0) lines.push("nothing was removed: fx clean --apply removes the items marked remove");
  return lines.map(printable);
}
