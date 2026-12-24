import { chmod, mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { git } from "./story-repo.ts";

/** A file's text, the target of a link, or the commit a submodule names. */
export type Entry = string | { readonly link: string } | { readonly submodule: string };

export interface KernelRepo {
  readonly root: string;
  /** The runner clone: `main` is checked out in it, the commits of `commit` are only git objects. */
  readonly clone: string;
  readonly workParent: string;
  readonly results: string;
  /** The commit of the first `main`. */
  readonly main: string;
  /** Commits `files` on `branch`, made from `base`, pushes it and fetches it in the clone; returns the commit. */
  commit(branch: string, base: string, files: Readonly<Record<string, Entry>>): Promise<string>;
}

async function commitFiles(seed: string, files: Readonly<Record<string, Entry>>, message: string): Promise<string> {
  const submodules: string[] = [];
  for (const [path, entry] of Object.entries(files)) {
    const target = join(seed, path);
    if (typeof entry !== "string" && "submodule" in entry) {
      submodules.push(`160000,${entry.submodule},${path}`);
      continue;
    }
    await rm(target, { force: true });
    await mkdir(dirname(target), { recursive: true });
    if (typeof entry === "string") await writeFile(target, entry);
    else await symlink(entry.link, target);
  }
  await git(["add", "-A"], seed);
  for (const info of submodules) await git(["update-index", "--add", "--cacheinfo", info], seed);
  await git(["commit", "-q", "-m", message], seed);
  return git(["rev-parse", "HEAD"], seed);
}

/** An origin whose `main` holds `files` and a runner clone of it, in a fresh temporary folder removed afterwards. */
export async function withKernelRepo(files: Readonly<Record<string, Entry>>, fn: (repo: KernelRepo) => Promise<void>): Promise<void> {
  const root = await realpath(await mkdtemp(join(tmpdir(), "fx-box-kernel-")));
  try {
    const origin = join(root, "O.git");
    const seed = join(root, "seed");
    const clone = join(root, "C");
    const results = join(root, "results");
    await git(["init", "-q", "--bare", "-b", "main", origin], root);
    await git(["init", "-q", "-b", "main", seed], root);
    for (const [key, value] of [
      ["user.name", "Ada"],
      ["user.email", "ada@example.com"],
      ["commit.gpgsign", "false"],
    ] as const) {
      await git(["config", key, value], seed);
    }
    await git(["remote", "add", "origin", origin], seed);
    const main = await commitFiles(seed, files, "main");
    await git(["push", "-q", "origin", "HEAD:refs/heads/main"], seed);
    await git(["clone", "-q", origin, clone], root);
    await mkdir(results);
    await chmod(results, 0o750);
    await fn({
      root,
      clone,
      workParent: join(root, "work"),
      results,
      main,
      commit: async (branch, base, changes) => {
        await git(["checkout", "-q", "-f", "-B", branch, base], seed);
        const sha = await commitFiles(seed, changes, `commit on ${branch}`);
        await git(["push", "-q", "-f", "origin", `HEAD:refs/heads/${branch}`], seed);
        await git(["fetch", "-q", "origin"], clone);
        return sha;
      },
    });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
