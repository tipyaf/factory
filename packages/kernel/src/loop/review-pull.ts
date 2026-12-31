import { execFile } from "node:child_process";
import { parsedPull, pullProblems, type PullRequest } from "../check/review-journal.ts";
import { setObjects, valueImports } from "../check/review-run.ts";
import { git, gitFailure } from "../git/git.ts";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";

export const MAIN = "refs/remotes/origin/main";
const SET_BRANCH = "refs/heads/review-set";
const SET = "refs/remotes/origin/review-set";
const SOURCES = "packages/kernel/src";

type Refused = { readonly problems: readonly Problem[] };

const refused = (code: string, message: string): Refused => ({ problems: [problem(code, message, 1)] });

/** What `gh` prints; `undefined` when it fails. */
export function ghText(root: string, args: readonly string[]): Promise<string | undefined> {
  return new Promise((resolve) => {
    execFile(process.env["FX_GH_BIN"] ?? "gh", [...args], { cwd: root, encoding: "utf8", maxBuffer: 8 * 1024 * 1024 }, (error, stdout) => {
      resolve(error === null ? stdout : undefined);
    });
  });
}

/** The pull request when it can be reviewed at `head`, with its commits and the tip of `origin/main` fetched. */
export async function readPullRequest(root: string, number: number, head: string): Promise<{ readonly pull: PullRequest } | Refused> {
  const printed = await ghText(root, ["pr", "view", String(number), "--json", "title,body,state,baseRefName,headRefOid,isCrossRepository"]);
  const pull = printed === undefined ? undefined : parsedPull(printed);
  if (pull === undefined) return refused("REVIEW_PULL", `gh cannot read the pull request ${String(number)}`);
  const problems = pullProblems(pull, head);
  if (problems.length > 0) return { problems };
  const fetched = await git(["fetch", "--quiet", "--no-tags", "origin", `+refs/heads/main:${MAIN}`, `refs/pull/${String(number)}/head`], root);
  return fetched.code === 0 ? { pull } : refused("REVIEW_GIT", `cannot fetch the commits: ${gitFailure(fetched)}`);
}

/** The commits that `head` has and `since` has not. */
export async function commitsBetween(root: string, since: string, head: string): Promise<string[]> {
  const listed = await git(["rev-list", "--end-of-options", head, `^${since}`, "--"], root);
  return listed.code === 0 ? listed.stdout.split("\n").filter((line) => line !== "") : [];
}

/** Fetches by id the commits that the clone lacks, as a head that a later push replaced; one that stays absent is reported by its reader. */
export async function fetchMissing(root: string, commits: readonly string[]): Promise<void> {
  for (const commit of new Set(commits)) {
    if (!/^[0-9a-f]{40,64}$/.test(commit)) continue;
    const present = await git(["cat-file", "-e", `${commit}^{commit}`], root);
    if (present.code !== 0) await git(["fetch", "--quiet", "--no-tags", "origin", commit], root);
  }
}

/** The objects of the fixed set of now; none only when the remote answers that it has no such branch. */
export async function forbiddenObjects(root: string): Promise<{ readonly objects: ReadonlySet<string> } | Refused> {
  const found = await git(["ls-remote", "origin", SET_BRANCH], root);
  if (found.code !== 0) return refused("REVIEW_GIT", `the remote does not answer for the branch review-set: ${gitFailure(found)}`);
  if (found.stdout.trim() === "") return { objects: new Set() };
  const fetched = await git(["fetch", "--quiet", "--no-tags", "origin", `+${SET_BRANCH}:${SET}`], root);
  if (fetched.code !== 0) return refused("REVIEW_GIT", `cannot fetch the branch review-set: ${gitFailure(fetched)}`);
  const listed = await git(["--no-replace-objects", "rev-list", "--objects", SET, "--"], root);
  if (listed.code !== 0) return refused("REVIEW_GIT", `cannot list the branch review-set: ${gitFailure(listed)}`);
  return { objects: setObjects(listed.stdout) };
}

/** The pack of the two commits and their trees and files, without any other commit. */
export async function commitPack(root: string, commits: readonly string[]): Promise<Uint8Array> {
  const listed = await git(["--no-replace-objects", "rev-list", "--objects", "--no-walk", ...commits, "--"], root);
  if (listed.code !== 0) throw new Error(`cannot list the objects: ${gitFailure(listed)}`);
  return new Promise((resolve, reject) => {
    const options = { cwd: root, encoding: "buffer", maxBuffer: 512 * 1024 * 1024 } as const;
    const child = execFile("git", ["--no-replace-objects", "pack-objects", "--stdout", "-q"], options, (error, stdout) => {
      if (error === null) resolve(stdout);
      else reject(new Error(`cannot pack the objects: ${error.message}`));
    });
    child.stdin?.on("error", () => undefined);
    child.stdin?.end(listed.stdout);
  });
}

/** The files of the kernel of `origin/main` that the entry `entry` reaches, with what makes them modules. */
export async function kernelFiles(root: string, entry: string): Promise<Map<string, Uint8Array>> {
  const texts = new Map<string, string>();
  const wanted = [entry];
  for (const file of wanted) {
    const shown = await git(["--no-replace-objects", "show", `${MAIN}:${SOURCES}/${file}`], root);
    if (shown.code !== 0) throw new Error(`origin/main has no ${SOURCES}/${file}`);
    texts.set(file, shown.stdout);
    wanted.push(...valueImports(file, shown.stdout).filter((name) => !wanted.includes(name)));
  }
  const files = new Map([...texts].map(([name, text]) => [`src/${name}`, Buffer.from(text)]));
  return files.set("package.json", Buffer.from('{ "type": "module" }\n'));
}
