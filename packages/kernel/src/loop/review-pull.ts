import { execFile } from "node:child_process";
import { parsedPull, pullProblems, type PullRequest } from "../check/review-journal.ts";
import { git } from "../git/git.ts";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";

export const MAIN = "refs/remotes/origin/main";

type Refused = { readonly problems: readonly Problem[] };

const refused = (code: string, message: string): Refused => ({ problems: [problem(code, message, 1)] });

function ghView(root: string, number: number): Promise<string | undefined> {
  const args = ["pr", "view", String(number), "--json", "title,body,state,baseRefName,headRefOid,isCrossRepository"];
  return new Promise((resolve) => {
    execFile(process.env["FX_GH_BIN"] ?? "gh", args, { cwd: root, encoding: "utf8", maxBuffer: 8 * 1024 * 1024 }, (error, stdout) => {
      resolve(error === null ? stdout : undefined);
    });
  });
}

/** The pull request when it can be reviewed at `head`, with its commits and the tip of `origin/main` fetched. */
export async function readPullRequest(root: string, number: number, head: string): Promise<{ readonly pull: PullRequest } | Refused> {
  const printed = await ghView(root, number);
  const pull = printed === undefined ? undefined : parsedPull(printed);
  if (pull === undefined) return refused("REVIEW_PULL", `gh cannot read the pull request ${String(number)}`);
  const problems = pullProblems(pull, head);
  if (problems.length > 0) return { problems };
  const fetched = await git(["fetch", "--quiet", "--no-tags", "origin", `+refs/heads/main:${MAIN}`, `refs/pull/${String(number)}/head`], root);
  return fetched.code === 0 ? { pull } : refused("REVIEW_GIT", `cannot fetch the commits: ${fetched.stderr.trim()}`);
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
