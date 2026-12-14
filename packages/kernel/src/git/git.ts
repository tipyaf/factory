import { execFile } from "node:child_process";
import { lstat, readFile, realpath } from "node:fs/promises";
import { join, resolve as resolvePath } from "node:path";
import { worktreeGitProblems, worktreeOf, type DotGitEntry } from "../story/worktree-git.ts";

export interface GitResult {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

async function readDotGit(worktree: string): Promise<{ entry: DotGitEntry; gitDir: string | undefined; backPointer: string | undefined }> {
  const path = join(worktree, ".git");
  const info = await lstat(path).catch(() => undefined);
  if (info === undefined) return { entry: undefined, gitDir: undefined, backPointer: undefined };
  if (info.isSymbolicLink()) return { entry: { kind: "link" }, gitDir: undefined, backPointer: undefined };
  if (info.isDirectory()) return { entry: { kind: "folder" }, gitDir: undefined, backPointer: undefined };
  const text = await readFile(path, "utf8").catch(() => "");
  const named = /^gitdir: (.+?)\n?$/.exec(text)?.[1];
  const gitDir = named === undefined ? undefined : await realpath(resolvePath(worktree, named)).catch(() => undefined);
  const backPointer = gitDir === undefined ? undefined : await readFile(join(gitDir, "gitdir"), "utf8").then((value) => value.trim(), () => undefined);
  return { entry: { kind: "file", text }, gitDir, backPointer };
}

/**
 * Runs git in `cwd`, with `env` added to the environment; never throws on a non-zero exit. In a story worktree, git
 * runs only on the worktree's own repository (`GIT_DIR`), and rejects with `WORKTREE_GIT_TAMPERED` when `.git` was redirected.
 */
export async function git(args: readonly string[], cwd: string, env: Readonly<Record<string, string>> = {}): Promise<GitResult> {
  const place = worktreeOf(await realpath(cwd).catch(() => cwd));
  if (place === undefined) return run(args, cwd, env);
  const found = await readDotGit(place.worktree);
  const problems = worktreeGitProblems({ ...place, dotGit: found.entry, gitDir: found.gitDir, backPointer: found.backPointer });
  if (problems.length > 0 || found.gitDir === undefined) throw new Error(`${problems[0]?.code ?? "WORKTREE_GIT_TAMPERED"}: ${problems[0]?.message ?? place.worktree}`);
  return run(["-c", "diff.ignoreSubmodules=all", ...args], cwd, { ...env, GIT_DIR: found.gitDir, GIT_WORK_TREE: place.worktree });
}

function run(args: readonly string[], cwd: string, env: Readonly<Record<string, string>>): Promise<GitResult> {
  return new Promise((resolve) => {
    execFile("git", [...args], { cwd, env: { ...process.env, ...env }, maxBuffer: 64 * 1024 * 1024 }, (error, stdout, stderr) => {
      const code = error === null ? 0 : typeof error.code === "number" ? error.code : 1;
      resolve({ code, stdout, stderr });
    });
  });
}

/** Runs git and returns its trimmed output; throws when it fails. */
export async function gitOk(args: readonly string[], cwd: string, env: Readonly<Record<string, string>> = {}): Promise<string> {
  const result = await git(args, cwd, env);
  if (result.code !== 0) throw new Error(`git ${args.join(" ")} failed: ${result.stderr.trim()}`);
  return result.stdout.trim();
}

export async function branchExists(cwd: string, branch: string): Promise<boolean> {
  return (await git(["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`], cwd)).code === 0;
}
