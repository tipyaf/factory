import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findSecrets, newLineInputs, secretProblems, type SecretRules } from "../check/secrets.ts";
import { nodeFs } from "../cli/node-fs.ts";
import { git, gitOk } from "../git/git.ts";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import { loadSecretRules } from "../state/secret-rules.ts";
import { readLoopConfig } from "../story/config.ts";
import { stateCommitFiles } from "../story/land.ts";
import { commitKind, stateCommitPlan, type FileChange, type StateFileTexts } from "../story/state-commit.ts";

export type StateCommitOutcome =
  | { readonly state: "committed"; readonly commit: string }
  | { readonly state: "unchanged" }
  | { readonly state: "no-branch" }
  | { readonly problems: readonly Problem[] };

/** The added lines of `git diff <range>`, whatever the user's git settings; a failed diff is a problem, never an empty one. */
export async function scannedDiff(cwd: string, range: readonly string[]): Promise<{ readonly diff: string } | { readonly problems: readonly Problem[] }> {
  const result = await git(["-c", "core.quotePath=false", "diff", "--text", "--no-ext-diff", "--no-textconv", "--no-color", "--src-prefix=a/", "--dst-prefix=b/", ...range, "--"], cwd);
  if (result.code === 0) return { diff: result.stdout };
  return { problems: [problem("SECRET_SCAN_FAILED", `the diff to scan could not be made: git ended with code ${String(result.code)}`, 1)] };
}

/** The bytes of each file of `root`, `undefined` for a missing one: what is scanned is what gets committed. */
export async function readContents(root: string, paths: readonly string[]): Promise<Map<string, Buffer | undefined>> {
  const contents = new Map<string, Buffer | undefined>();
  for (const path of paths) {
    const content = await readFile(join(root, path)).catch((error: unknown) => {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw error;
    });
    contents.set(path, content);
  }
  return contents;
}

/** The secrets in the lines of `contents` that the file at `tip` lacks. */
export async function scanContents(root: string, tip: string, contents: ReadonlyMap<string, Buffer | undefined>, rules: SecretRules): Promise<Problem[]> {
  const problems: Problem[] = [];
  for (const [path, content] of contents) {
    if (content === undefined) continue;
    const there = await git(["show", `${tip}:${path}`], root);
    const inputs = newLineInputs(path, content.toString("utf8"), there.code === 0 ? there.stdout : undefined);
    problems.push(...secretProblems(findSecrets(inputs, rules)));
  }
  return problems;
}

/** `contents` is what the caller will commit, when it has already read it. */
export async function stateSecrets(root: string, tip: string, paths: readonly string[], contents?: ReadonlyMap<string, Buffer | undefined>): Promise<readonly Problem[]> {
  const loaded = await loadSecretRules(root);
  if ("problems" in loaded) return loaded.problems;
  return scanContents(root, tip, contents ?? (await readContents(root, paths)), loaded.rules);
}

/** Writes `content` to the object store as it is, through a file of `scratch`; its id. */
export async function writeBlob(root: string, scratch: string, content: string | Buffer): Promise<string> {
  const file = join(scratch, "blob");
  await writeFile(file, content);
  return gitOk(["hash-object", "-w", "--no-filters", "--", file], root);
}

/** The path of the worktree that has `ref` checked out, when one does. */
export async function checkedOutAt(root: string, ref: string): Promise<string | undefined> {
  const listed = await gitOk(["worktree", "list", "--porcelain"], root);
  const entry = listed.split("\n\n").find((item) => item.split("\n").includes(`branch ${ref}`));
  return entry?.split("\n")[0]?.replace(/^worktree /, "");
}

async function stateFiles(root: string, request: string): Promise<string[]> {
  const names = await readdir(join(root, ".factory", "state")).catch(() => []);
  return stateCommitFiles(request, names.filter((name) => name.endsWith(".jsonl")).map((name) => `.factory/state/${name}`));
}

type Attempt = { readonly state: "committed"; readonly commit: string } | { readonly state: "unchanged" } | { readonly state: "moved" } | { readonly problems: readonly Problem[] };

/** The files a state commit on `tip` would write, or why it cannot be made: records that diverged, or a secret. */
async function plannedWrites(root: string, tip: string, paths: readonly string[], rules: SecretRules): Promise<{ readonly written: readonly (readonly [string, string])[] } | { readonly problems: readonly Problem[] }> {
  const files: Record<string, StateFileTexts> = {};
  for (const path of paths) {
    const shown = await git(["show", `${tip}:${path}`], root);
    files[path] = { work: (await nodeFs.readText(join(root, path))) ?? "", tip: shown.code === 0 ? shown.stdout : undefined };
  }
  const plan = stateCommitPlan(files);
  if (plan.problems.length > 0) return { problems: plan.problems };
  const written = Object.entries(plan.writes);
  const secrets = written.flatMap(([path]) => secretProblems(findSecrets(newLineInputs(path, files[path]?.work ?? "", files[path]?.tip), rules)));
  return secrets.length > 0 ? { problems: secrets } : { written };
}

async function attempt(root: string, ref: string, tip: string, paths: readonly string[], subject: string, rules: SecretRules): Promise<Attempt> {
  const planned = await plannedWrites(root, tip, paths, rules);
  if ("problems" in planned) return planned;
  const { written } = planned;
  if (written.length === 0) return { state: "unchanged" };
  const scratch = await mkdtemp(join(tmpdir(), "fx-index-"));
  try {
    const env = { GIT_INDEX_FILE: join(scratch, "index") };
    await gitOk(["read-tree", tip], root, env);
    for (const [path, text] of written) {
      const blob = await writeBlob(root, scratch, text);
      await gitOk(["update-index", "--add", "--cacheinfo", `100644,${blob},${path}`], root, env);
    }
    const tree = await gitOk(["write-tree"], root, env);
    const commit = await gitOk(["commit-tree", tree, "-p", tip, "-m", subject], root);
    const moved = await git(["update-ref", ref, commit, tip], root);
    return moved.code === 0 ? { state: "committed", commit } : { state: "moved" };
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

export async function changesOf(root: string, commit: string, env: Readonly<Record<string, string>> = {}): Promise<FileChange[] | undefined> {
  const raw = await git(["diff-tree", "-r", "--raw", "--no-renames", "--no-commit-id", "-z", commit], root, env);
  if (raw.code !== 0) return undefined;
  const fields = raw.stdout.split("\0");
  const changes: FileChange[] = [];
  for (let at = 0; at + 1 < fields.length; at += 2) {
    const [, , mode = "", , , status = ""] = /^:(\d+) (\d+) ([0-9a-f]+) ([0-9a-f]+) (\w)/.exec(fields[at] ?? "") ?? [];
    const path = fields[at + 1] ?? "";
    const before = status === "A" ? undefined : await git(["show", `${commit}~1:${path}`], root, env);
    const after = status === "D" ? undefined : await git(["show", `${commit}:${path}`], root, env);
    changes.push({ path, status, mode, before: before?.code === 0 ? before.stdout : undefined, after: after?.code === 0 ? after.stdout : undefined });
  }
  return changes;
}

/** The commits whose content is the tested one: the tip, each state-only commit below it and the first commit that is not; `unread` when git could not tell what that one is. */
export async function walkSameHeads(root: string, head: string, env: Readonly<Record<string, string>> = {}): Promise<{ readonly heads: Set<string>; readonly unread: boolean }> {
  const heads = new Set([head]);
  let commit = head;
  for (;;) {
    const parents = (await git(["rev-list", "--parents", "-n", "1", commit], root, env)).stdout.trim().split(" ").slice(1);
    const [parent] = parents;
    if (parents.length !== 1 || parent === undefined) return { heads, unread: false };
    const kind = commitKind(await changesOf(root, commit, env));
    if (kind !== "state") return { heads, unread: kind === "unread" };
    heads.add(parent);
    commit = parent;
  }
}

export async function sameHeads(root: string, head: string): Promise<Set<string>> {
  return (await walkSameHeads(root, head)).heads;
}

/** Commits the main checkout's new state records on `fx/<request>/integration` through a temporary index, leaving its `HEAD`, index and files alone (REQ-034/S-1). */
export async function commitStateRecords(root: string, request: string, subject: string): Promise<StateCommitOutcome> {
  const ref = `refs/heads/fx/${request}/integration`;
  const mainBranch = readLoopConfig((await nodeFs.readText(join(root, ".factory", "project.yaml"))) ?? "").mainBranch;
  const exists = await git(["rev-parse", "--verify", "--quiet", ref], root);
  if (exists.code !== 0) return { state: "no-branch" };
  const loaded = await loadSecretRules(root);
  if ("problems" in loaded) return { problems: loaded.problems };
  const paths = await stateFiles(root, request);
  if ((await git(["merge-base", "--is-ancestor", ref, mainBranch], root)).code === 0) {
    // A branch at the main branch's tip takes no commit, but a secret among its new records is still reported.
    const secrets = await scanContents(root, ref, await readContents(root, paths), loaded.rules);
    return secrets.length > 0 ? { problems: secrets } : { state: "no-branch" };
  }
  const where = await checkedOutAt(root, ref);
  if (where !== undefined) {
    // The person commits the records there: what would refuse this commit is said too.
    const planned = await plannedWrites(root, exists.stdout.trim(), paths, loaded.rules);
    const found = "problems" in planned ? planned.problems : [];
    return { problems: [...found, problem("STATE_COMMIT_CHECKED_OUT", `fx/${request}/integration is checked out in ${where}; commit the records there`, 1)] };
  }
  let result = await attempt(root, ref, exists.stdout.trim(), paths, subject, loaded.rules);
  if ("state" in result && result.state === "moved") {
    result = await attempt(root, ref, await gitOk(["rev-parse", ref], root), paths, subject, loaded.rules);
  }
  if ("state" in result && result.state === "moved") {
    return { problems: [problem("STATE_COMMIT_MOVED", `fx/${request}/integration moved while the records were committed; run the command again`, 1)] };
  }
  return result;
}
