import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { git } from "./story-repo.ts";
import { run } from "./temp-workspace.ts";

/** A change to one path of a tree: its new text, a symlink to `symlink`, or `null` to delete it. */
export type TreeEdit = string | { readonly symlink: string } | null;

/**
 * Commits `edits` on top of `parent` with `git commit-tree` and a temporary index, leaving the main
 * checkout's `HEAD`, index and working files alone; returns the new commit (no ref is moved).
 */
export async function commitOnto(root: string, parent: string, edits: Readonly<Record<string, TreeEdit>>, message: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "fx-tree-"));
  const env = { GIT_INDEX_FILE: join(dir, "index") };
  const plumb = async (args: readonly string[]): Promise<string> => {
    const result = await run("git", args, root, env);
    if (result.code !== 0) throw new Error(`git ${args.join(" ")} failed: ${result.stderr}`);
    return result.stdout.trim();
  };
  try {
    await plumb(["read-tree", parent]);
    let n = 0;
    for (const [path, edit] of Object.entries(edits)) {
      if (edit === null) {
        await plumb(["update-index", "--force-remove", path]);
        continue;
      }
      const blobFile = join(dir, `blob-${String(n++)}`);
      await writeFile(blobFile, typeof edit === "string" ? edit : edit.symlink);
      const blob = await plumb(["hash-object", "-w", blobFile]);
      const mode = typeof edit === "string" ? "100644" : "120000";
      await plumb(["update-index", "--add", "--cacheinfo", `${mode},${blob},${path}`]);
    }
    const tree = await plumb(["write-tree"]);
    return await plumb(["commit-tree", tree, "-p", parent, "-m", message]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** The merge commit of `theirs` into `ours`, which do not conflict, without a checkout; no ref is moved. */
export async function mergeOnto(root: string, ours: string, theirs: string, message: string): Promise<string> {
  const tree = await git(["merge-tree", "--write-tree", ours, theirs], root);
  return git(["commit-tree", tree, "-p", ours, "-p", theirs, "-m", message], root);
}

/** Points `refs/heads/<branch>` at `commit`. */
export async function setBranch(root: string, branch: string, commit: string): Promise<void> {
  await git(["update-ref", `refs/heads/${branch}`, commit], root);
}

/** The main checkout's `.factory/state/*.jsonl` files, path to text. */
export async function stateFiles(root: string): Promise<Record<string, string>> {
  const names = (await readdir(join(root, ".factory", "state"))).filter((name) => name.endsWith(".jsonl")).sort();
  const files: Record<string, string> = {};
  for (const name of names) files[`.factory/state/${name}`] = await readFile(join(root, ".factory", "state", name), "utf8");
  return files;
}

/** The commit's changed paths as `git diff-tree --name-status` gives them: `["A\t<path>", ...]`. */
export async function changedPaths(root: string, commit: string): Promise<string[]> {
  const text = await git(["diff-tree", "-r", "--no-commit-id", "--name-status", commit], root);
  return text.split("\n").filter((line) => line !== "");
}

/** The tip of `branch`, its parent and its subject. */
export async function tipOf(root: string, branch: string): Promise<{ tip: string; parent: string; subject: string }> {
  const tip = await git(["rev-parse", branch], root);
  const parent = await git(["rev-parse", `${tip}^`], root);
  const subject = await git(["log", "-1", "--format=%s", tip], root);
  return { tip, parent, subject };
}
