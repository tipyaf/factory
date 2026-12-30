import { posix } from "node:path";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";

/** The worktree's `.git` entry as read without following a link; `undefined` when it does not exist. */
export type DotGitEntry = { readonly kind: "file"; readonly text: string } | { readonly kind: "link" | "folder" } | undefined;

export interface WorktreeGitInput {
  readonly root: string;
  readonly worktree: string;
  readonly dotGit: DotGitEntry;
  readonly gitDir: string | undefined;
  readonly backPointer: string | undefined;
}

/** The main checkout and the worktree of `path` when it is a worktree folder `<P>/<N>.worktrees/<W>` or inside one. Pure. */
export function worktreeOf(path: string): { readonly root: string; readonly worktree: string } | undefined {
  const match = /^(.*\/[^/]+)\.worktrees\/([^/]+)(?:\/.*)?$/.exec(path);
  const base = match?.[1];
  const name = match?.[2];
  if (base === undefined || name === undefined || !posix.isAbsolute(path)) return undefined;
  return { root: base, worktree: `${base}.worktrees/${name}` };
}

/** What a git command does to the list of worktrees: it writes it anyway, or only when its branch, worktree or lock exists. */
export type WorktreeListUse = { readonly kind: "always" } | { readonly kind: "branch"; readonly name: string } | { readonly kind: "remove" | "unlock"; readonly path: string };

/** Where the git command stands: after git's own options, of which `-c` and `-C` take the next argument as their value. */
function commandAt(args: readonly string[]): number {
  let at = 0;
  for (let arg = args[at]; arg?.startsWith("-") === true; arg = args[at]) at += arg === "-c" || arg === "-C" ? 2 : 1;
  return at;
}

/** The use the command makes of the list, `branch -D` reading every entry of it; undefined when it needs no lock. Pure. */
export function worktreeListUse(args: readonly string[]): WorktreeListUse | undefined {
  const [command, action = ""] = args.slice(commandAt(args));
  const target = args.at(-1) ?? "";
  if (command === "branch") return action === "-d" || action === "-D" ? { kind: "branch", name: target } : undefined;
  if (command !== "worktree") return undefined;
  if (action === "add" || action === "prune") return { kind: "always" };
  return action === "remove" || action === "unlock" ? { kind: action, path: target } : undefined;
}

/** One `WORKTREE_GIT_TAMPERED` problem unless the worktree's `.git` names the worktree's own repository in the main checkout. Pure. */
export function worktreeGitProblems(input: WorktreeGitInput): Problem[] {
  const fail = (why: string): Problem[] => [problem("WORKTREE_GIT_TAMPERED", `the git entry of ${input.worktree} ${why}`, 1)];
  const { dotGit } = input;
  if (dotGit?.kind !== "file") return fail("is not a regular file");
  if (!/^gitdir: [^\n]+\n?$/.test(dotGit.text)) return fail("is not a single `gitdir:` line");
  const prefix = `${input.root}/.git/worktrees/`;
  const name = input.gitDir?.startsWith(prefix) === true ? input.gitDir.slice(prefix.length) : "";
  if (name === "" || name.includes("/")) return fail("does not name a worktree repository of the main checkout");
  if (input.backPointer !== `${input.worktree}/.git`) return fail("is not the one its repository points back to");
  return [];
}

export interface NestedRepoInput {
  readonly worktree: string;
  readonly nestedGitPaths: readonly string[];
  readonly gitmodules: string | undefined;
  readonly rootGitmodules: string | undefined;
}

/** The arguments that keep a worktree from naming hooks, a monitor or an LFS filter the kernel's git would run. Pure. */
export function gitSafetyArgs(hooksDir: string): string[] {
  return ["-c", `core.hooksPath=${hooksDir}`, "-c", "core.fsmonitor=false", "-c", "filter.lfs.process=", "-c", "filter.lfs.smudge=", "-c", "filter.lfs.clean=", "-c", "filter.lfs.required=false"];
}

/** The paths of a worktree that no agent run and no kernel command may write: `.gitmodules` and the copy of the main checkout's hooks folder. Pure. */
export function worktreeProtectedPaths(input: { readonly root: string; readonly worktree: string; readonly hooksDir: string }): string[] {
  const paths = [`${input.worktree}/.gitmodules`];
  const { root, hooksDir } = input;
  const inside = hooksDir.startsWith(`${root}/`) && hooksDir !== `${root}/.git` && !hooksDir.startsWith(`${root}/.git/`);
  if (inside) paths.push(`${input.worktree}/${hooksDir.slice(root.length + 1)}`);
  return paths;
}

/** One `WORKTREE_NESTED_REPO` problem when the worktree holds a nested repository or a `.gitmodules` the main checkout does not have. Pure. */
export function nestedRepoProblems(input: NestedRepoInput): Problem[] {
  const reasons: string[] = [];
  if (input.nestedGitPaths.length > 0) reasons.push(`nested git entries: ${input.nestedGitPaths.join(", ")}`);
  if (input.gitmodules !== undefined && input.gitmodules !== input.rootGitmodules) reasons.push("a .gitmodules that the main checkout does not have");
  if (reasons.length === 0) return [];
  return [problem("WORKTREE_NESTED_REPO", `the worktree ${input.worktree} holds ${reasons.join(" and ")}`, 1)];
}
