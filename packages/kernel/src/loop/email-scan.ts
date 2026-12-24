import { readFile } from "node:fs/promises";
import { addedByEvery, commitProblems, followsObject, identityProblems, isCommitSha, lineProblems, scanFailed, signature, type Who } from "../check/emails.ts";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";

export type GitRunner = (args: readonly string[]) => Promise<{ readonly code: number; readonly stdout: string }>;

// The diffs are read as text, whatever the attributes and the git settings say.
const PATCH = ["-p", "-r", "-U0", "-M", "-l0", "--text", "--no-ext-diff", "--no-textconv", "--no-color", "--submodule=short", "--src-prefix=a/", "--dst-prefix=b/"];

function refusal(message: string): Problem {
  return problem("EMAIL_SCAN_FAILED", message, 1);
}

function reader(git: GitRunner): GitRunner {
  return (args) => git(["--no-replace-objects", "-c", "core.quotePath=false", ...args]);
}

/** The patch of each command; a failed one is a problem, never an empty diff. */
async function patches(run: GitRunner, commands: readonly (readonly string[])[], what: string): Promise<{ readonly diffs: string[] } | { readonly problem: Problem }> {
  const diffs: string[] = [];
  for (const command of commands) {
    const result = await run(command);
    if (result.code !== 0) return { problem: scanFailed(what, result.code) };
    diffs.push(result.stdout);
  }
  return { diffs };
}

/** The commits a merge in progress brings in; none when no merge is. */
async function mergeHeads(run: GitRunner): Promise<{ readonly heads: readonly string[] } | { readonly problem: Problem }> {
  const named = await run(["rev-parse", "--path-format=absolute", "--git-path", "MERGE_HEAD"]);
  if (named.code !== 0) return { problem: scanFailed("the state of the merge", named.code) };
  try {
    const text = await readFile(named.stdout.replace(/\n$/, ""), "utf8");
    return { heads: text.split("\n").filter((row) => row !== "") };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { heads: [] };
    return { problem: refusal("the file MERGE_HEAD could not be read") };
  }
}

async function identityOfNow(run: GitRunner, who: Who): Promise<Problem[]> {
  const found = await run(["var", `GIT_${who.toUpperCase()}_IDENT`]);
  return identityProblems("staged", who, found.code === 0 ? signature(found.stdout).email : undefined);
}

async function stagedLines(run: GitRunner): Promise<Problem[]> {
  let base = "HEAD";
  if ((await run(["rev-parse", "--verify", "--quiet", "HEAD^{commit}"])).code !== 0) {
    const empty = await run(["hash-object", "-t", "tree", "/dev/null"]);
    if (empty.code !== 0) return [scanFailed("the empty tree", empty.code)];
    base = empty.stdout.trim();
  }
  const merged = await mergeHeads(run);
  if ("problem" in merged) return [merged.problem];
  const made = await patches(run, [base, ...merged.heads].map((from) => ["diff-index", "--cached", ...PATCH, from, "--"]), "the staged change");
  return "problem" in made ? [made.problem] : lineProblems("staged", addedByEvery(made.diffs));
}

export async function scanStaged(git: GitRunner): Promise<Problem[]> {
  const run = reader(git);
  return [...(await identityOfNow(run, "author")), ...(await identityOfNow(run, "committer")), ...(await stagedLines(run))];
}

async function commitSha(run: GitRunner, revision: string, option: string): Promise<{ readonly sha: string } | { readonly problem: Problem }> {
  // The value is not quoted: it may be an address.
  if (revision.startsWith("-")) return { problem: refusal(`the value of ${option} starts with \`-\``) };
  const found = await run(["rev-parse", "--verify", "--quiet", "--end-of-options", `${revision}^{commit}`]);
  if (found.code !== 0) return { problem: scanFailed(`the commit of ${option}`, found.code) };
  const sha = found.stdout.trim();
  return isCommitSha(sha) ? { sha } : { problem: refusal(`the value of ${option} does not name a commit`) };
}

async function remoteTips(run: GitRunner, remote: string): Promise<{ readonly tips: readonly string[] } | { readonly problem: Problem }> {
  // A pattern character would reach the branches of other remotes.
  if (remote.startsWith("-") || /[*?[\\]/.test(remote)) {
    return { problem: refusal("the value of --without-remote is not the name of a remote") };
  }
  const listed = await run(["for-each-ref", "--format=%(objectname)", `refs/remotes/${remote}/`]);
  if (listed.code !== 0) return { problem: scanFailed("the branches of the remote", listed.code) };
  return { tips: listed.stdout.split("\n").filter((row) => row !== "") };
}

async function commitScan(run: GitRunner, sha: string, parents: readonly string[]): Promise<Problem[]> {
  const short = sha.slice(0, 7);
  const object = await run(["cat-file", "commit", sha]);
  if (object.code !== 0) return [scanFailed(`the commit ${short}`, object.code)];
  if (!followsObject(object.stdout, parents)) return [refusal(`the parents of the commit ${short} are cut off or replaced, as in a shallow clone`)];
  const problems = commitProblems(short, object.stdout);
  const commands = parents.length === 0
    ? [["diff-tree", "--root", "--no-commit-id", ...PATCH, sha, "--"]]
    : parents.map((parent) => ["diff-tree", ...PATCH, parent, sha, "--"]);
  const made = await patches(run, commands, `the change of ${short}`);
  return [...problems, ...("problem" in made ? [made.problem] : lineProblems(short, addedByEvery(made.diffs)))];
}

export interface CommitRange {
  readonly head: string;
  readonly without: readonly string[];
  readonly withoutRemote?: string;
}

/** The problems of each commit of `head` that no excluded revision reaches. `git` may be a runner that reads objects only. */
export async function scanCommits(git: GitRunner, range: CommitRange): Promise<Problem[]> {
  const run = reader(git);
  const head = await commitSha(run, range.head, "--commits");
  if ("problem" in head) return [head.problem];
  const excluded: string[] = [];
  for (const revision of range.without) {
    const found = await commitSha(run, revision, "--without");
    if ("problem" in found) return [found.problem];
    excluded.push(found.sha);
  }
  if (range.withoutRemote !== undefined) {
    const found = await remoteTips(run, range.withoutRemote);
    if ("problem" in found) return [found.problem];
    excluded.push(...found.tips);
  }
  const listed = await run(["rev-list", "--parents", head.sha, "--not", ...excluded, "--"]);
  if (listed.code !== 0) return [scanFailed("the list of the commits", listed.code)];
  // A diff takes a missing blob from a matching working file; this reads the object store only.
  const verified = await run(["rev-list", "--objects", "--verify-objects", "--quiet", head.sha, "--not", ...excluded, "--"]);
  if (verified.code !== 0) return [scanFailed("an object of the new commits", verified.code)];
  // Gathered as lists: a commit may hold more problems than a call takes arguments.
  const problems: Problem[][] = [];
  for (const row of listed.stdout.split("\n").filter((item) => item !== "")) {
    const [sha = "", ...parents] = row.split(" ");
    problems.push(await commitScan(run, sha, parents));
  }
  return problems.flat();
}
