import { execFileSync } from "node:child_process";
import { cp, mkdir, mkdtemp, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { repoRoot } from "./temp-workspace.ts";

/** A fresh folder under `/private/tmp`, else under the process's own `TMPDIR` when `/private/tmp` cannot be written. */
export async function worktreeFolder(): Promise<string> {
  const dir = await mkdtemp("/private/tmp/fx-sandbox-wt-").catch((error: unknown) => {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "EPERM" || code === "EACCES") return mkdtemp(join(tmpdir(), "fx-sandbox-wt-"));
    throw error;
  });
  return realpath(dir);
}

/** Copies the files the checkout under test tracks, as they are on disk, into `worktree`. */
export async function copyTrackedFiles(worktree: string): Promise<void> {
  const files = execFileSync("git", ["ls-files", "-z"], { cwd: repoRoot, encoding: "utf8" }).split("\0").filter((file) => file !== "");
  for (const file of files) {
    await mkdir(dirname(join(worktree, file)), { recursive: true });
    await cp(join(repoRoot, file), join(worktree, file), { verbatimSymlinks: true }).catch((error: unknown) => {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    });
  }
}
