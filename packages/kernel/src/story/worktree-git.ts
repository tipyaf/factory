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
