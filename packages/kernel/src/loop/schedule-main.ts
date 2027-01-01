import { realpath } from "node:fs/promises";
import { relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { git, gitFailure, gitOk } from "../git/git.ts";
import type { ResultProblem } from "../story/schedule-stop.ts";
import { changesKernel } from "../story/sync.ts";
import { FETCH_ENV, fetchRetrying } from "./fetch.ts";
import { syncState } from "./sync.ts";

/** What `fx schedule run` does to keep the main branch up to date (REQ-074/S-6). */

const FETCH_MS = 60_000;

export async function hasOrigin(root: string): Promise<boolean> {
  return (await git(["remote", "get-url", "origin"], root)).code === 0;
}

/** Fetches the main branch alone, without any question of git or ssh; the reason when it failed. */
export async function fetchMain(root: string, mainBranch: string, signal: AbortSignal): Promise<string | undefined> {
  const own = process.env["GIT_SSH_COMMAND"] !== undefined || process.env["GIT_SSH"] !== undefined || (await git(["config", "--get", "core.sshCommand"], root)).code === 0;
  const env = { ...FETCH_ENV, GIT_TERMINAL_PROMPT: "0", GIT_ASKPASS: "", GCM_INTERACTIVE: "never", ...(own ? {} : { GIT_SSH_COMMAND: "ssh -o BatchMode=yes" }) };
  const args = ["-c", "remote.origin.followRemoteHEAD=never", "fetch", "--quiet", "--refmap=", "--no-tags", "--no-prune", "--no-recurse-submodules", "--no-write-fetch-head", "--no-auto-maintenance"];
  const refspec = `+refs/heads/${mainBranch}:refs/remotes/origin/${mainBranch}`;
  const deadline = Date.now() + FETCH_MS;
  const result = await fetchRetrying(() => git([...args, "origin", refspec], root, env, deadline, "utf8", signal), signal);
  return result.code === 0 ? undefined : gitFailure(result).replace(/\s*\n\s*/g, " ");
}

/** Whether the checkout lacks commits of the last fetched main branch; a checkout that is only ahead does not. */
export async function behindMain(root: string, mainBranch: string): Promise<boolean> {
  const ref = `refs/remotes/origin/${mainBranch}`;
  if ((await git(["rev-parse", "--verify", "--quiet", ref], root)).code !== 0) return false;
  return (await git(["merge-base", "--is-ancestor", ref, "HEAD"], root)).code !== 0;
}

/** The folder of the running kernel relative to the checkout; undefined when it is outside. */
export async function kernelFolder(root: string): Promise<string | undefined> {
  const folder = relative(await realpath(root), await realpath(fileURLToPath(new URL("../../", import.meta.url))));
  return folder === ".." || folder.startsWith(`..${sep}`) ? undefined : folder;
}

export async function headOf(root: string): Promise<string> {
  return gitOk(["rev-parse", "HEAD"], root);
}

/** Whether `HEAD` has, since `before`, changed a file of the running kernel in `folder`. */
export async function newKernelSince(root: string, before: string, folder: string): Promise<boolean> {
  const head = await headOf(root);
  if (head === before) return false;
  const changed = (await gitOk(["diff", "--name-only", "--no-renames", "-z", before, head], root)).split("\0").filter((path) => path !== "");
  return changesKernel(changed, folder);
}

/** Moves the checkout to the fetched main branch with the sync of `fx state sync`; its problems when it refuses. */
export async function moveMain(root: string, mainBranch: string): Promise<readonly ResultProblem[]> {
  const outcome = await syncState(root, mainBranch, { fetched: true });
  return outcome.ok ? [] : outcome.problems;
}
