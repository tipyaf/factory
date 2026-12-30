import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./temp-workspace.ts";

export const INTEGRATION = "fx/REQ-010/integration";

/** The other story's passing test that the integration commit of REQ-034/S-2 brings. */
export const OTHER_TEST_FILE = "packages/kernel/test/unit/other.test.ts";
export const OTHER_TEST = 'import { it } from "vitest";\nit("REQ-010/S-2/AC-1 other", () => {});\n';

async function git(args: readonly string[], cwd: string, env: Readonly<Record<string, string>> = {}): Promise<string> {
  const result = await run("git", args, cwd, env);
  if (result.code !== 0) throw new Error(`git ${args.join(" ")} failed: ${result.stderr}`);
  return result.stdout.trim();
}

/**
 * Adds `files` to `branch` in one commit, without a checkout: a temporary index read from the tip, the blobs written,
 * a tree and a commit on top of the tip, then the ref moved (the pattern of `commitState`). Returns the new tip.
 */
export async function commitOnBranch(root: string, files: Readonly<Record<string, string | Uint8Array>>, branch = INTEGRATION, message = "fix: a hand fix on the integration branch"): Promise<string> {
  const scratch = await mkdtemp(join(tmpdir(), "fx-commit-"));
  try {
    const env = { GIT_INDEX_FILE: join(scratch, "index") };
    const tip = await git(["rev-parse", `refs/heads/${branch}`], root);
    await git(["read-tree", tip], root, env);
    for (const [path, text] of Object.entries(files)) {
      const source = join(scratch, "blob");
      await writeFile(source, text);
      const blob = await git(["hash-object", "-w", source], root);
      await git(["update-index", "--add", "--cacheinfo", `100644,${blob},${path}`], root, env);
    }
    const tree = await git(["write-tree"], root, env);
    const commit = await git(["commit-tree", tree, "-p", tip, "-m", message], root);
    await git(["update-ref", `refs/heads/${branch}`, commit, tip], root);
    return commit;
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

/** Moves the integration branch by the commit of REQ-034/S-2/AC-3: it adds the other story's passing test. */
export function moveIntegration(root: string): Promise<string> {
  return commitOnBranch(root, { [OTHER_TEST_FILE]: OTHER_TEST });
}

export const RESTART_REASON = "integration moved after the red";
export const RESTART_ARGS = ["story", "restart", "REQ-010/S-1", "--reason", RESTART_REASON, "--cause", "kernel"] as const;

/** The two ways out of a moved branch or a changed test, as every message of such a defect of REQ-010/S-1 ends (REQ-078/S-1). */
export const RESTART_WAYS =
  'to drop this attempt, run fx story restart REQ-010/S-1 --reason "<text>" --cause <code|test|spec|environment|kernel> (the old tip stays in a backup tag); ' +
  `to keep a commit, put it on ${INTEGRATION} first, then run that command`;
