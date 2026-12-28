import { realpath } from "node:fs/promises";
import { relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { git, gitOk } from "../git/git.ts";
import type { ResultProblem } from "../story/schedule-stop.ts";
import { changesKernel } from "../story/sync.ts";
import { syncState } from "./sync.ts";

/** What `fx schedule run` does to keep the main branch up to date (REQ-074/S-6). */

const FETCH_MS = 60_000;

export async function hasOrigin(root: string): Promise<boolean> {
  return (await git(["remote", "get-url", "origin"], root)).code === 0;
}

/** Fetches the main branch alone, without any question of git or ssh; the reason when it failed. */
export async function fetchMain(root: string, mainBranch: string, signal: AbortSignal): Promise<string | undefined> {
  const own = process.env["GIT_SSH_COMMAND"] !== undefined || process.env["GIT_SSH"] !== undefined || (await git(["config", "--get", "core.sshCommand"], root)).code === 0;
  const env = { GIT_TERMINAL_PROMPT: "0", GIT_ASKPASS: "", GCM_INTERACTIVE: "never", ...(own ? {} : { GIT_SSH_COMMAND: "ssh -o BatchMode=yes" }) };
  const args = ["-c", "remote.origin.followRemoteHEAD=never", "fetch", "--quiet", "--no-tags", "--no-prune", "--no-recurse-submodules", "--no-write-fetch-head", "--no-auto-maintenance"];
  const refspec = `+refs/heads/${mainBranch}:refs/remotes/origin/${mainBranch}`;
  const result = await git([...args, "origin", refspec], root, env, Date.now() + FETCH_MS, "utf8", signal);
  return result.code === 0 ? undefined : result.stderr.trim().replace(/\s*\n\s*/g, " ");
}

/** Whether the checkout lacks commits of the last fetched main branch; a checkout that is only ahead does not. */
export async function behindMain(root: string, mainBranch: string): Promise<boolean> {
  const ref = `refs/remotes/origin/${mainBranch}`;
  if ((await git(["rev-parse", "--verify", "--quiet", ref], root)).code !== 0) return false;
  return (await git(["merge-base", "--is-ancestor", ref, "HEAD"], root)).code !== 0;
}

/** The folder of the running kernel relative to the checkout; undefined when it is outside. */
async function kernelFolder(root: string): Promise<string | undefined> {
  const folder = relative(await realpath(root), await realpath(fileURLToPath(new URL("../../", import.meta.url))));
  return folder === ".." || folder.startsWith(`..${sep}`) ? undefined : folder;
}

export type Move = { readonly ok: true; readonly newKernel: boolean } | { readonly ok: false; readonly problems: readonly ResultProblem[] };

/** Moves the checkout to the fetched main branch with the sync of `fx state sync`. */
export async function moveMain(root: string, mainBranch: string): Promise<Move> {
  const before = await gitOk(["rev-parse", "HEAD"], root);
  const folder = await kernelFolder(root);
  const outcome = await syncState(root, mainBranch, { fetched: true });
  if (!outcome.ok) return { ok: false, problems: outcome.problems };
  const changed = (await gitOk(["diff", "--name-only", "--no-renames", "-z", before, outcome.head], root)).split("\0").filter((path) => path !== "");
  return { ok: true, newKernel: folder !== undefined && changesKernel(changed, folder) };
}
