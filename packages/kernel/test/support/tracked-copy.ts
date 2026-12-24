import { execFileSync } from "node:child_process";
import { cp, mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { repoRoot } from "./temp-workspace.ts";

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
