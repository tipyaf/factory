import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, realpath, rename, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { vi } from "vitest";
import { linkDependencies } from "../../src/loop/start.ts";
import { openStory, type StoryContext } from "../../src/loop/story-context.ts";
import { put } from "./link-repo.ts";
import { removeLocked } from "./locked-folders.ts";
import { git, PROJECT_FILES, RED_TEST, RED_TEST_FILE, TARGET, withoutTestChecks } from "./story-repo.ts";
import { repoRoot } from "./temp-workspace.ts";

/** The tracked source file the story changed. */
export const CHANGED_SOURCE = "packages/kernel/src/index.ts";
export const INTEGRATION_REF = "refs/heads/fx/REQ-010/integration";

export interface IdentityRepo {
  /** The main checkout, with a `node_modules` folder of its own. */
  readonly root: string;
  readonly worktree: string;
  /** A folder beside the main checkout. */
  readonly outside: string;
  /** The first folder of `PATH`: it holds the `git` and the `pnpm` that are found. */
  readonly bin: string;
  readonly context: StoryContext;
}

export type Undo = () => Promise<void>;

/** Writes `text` in place of the content of an existing file; the answer puts the old bytes back. */
export async function rewrite(path: string, text: string): Promise<Undo> {
  const before = await readFile(path);
  await writeFile(path, text);
  return () => writeFile(path, before);
}

/** Puts another program in place of `path`; the answer puts the old file back, with its own modification time. */
export async function replaceProgram(path: string, text: string): Promise<Undo> {
  await rename(path, `${path}.before`);
  await writeFile(path, text, { mode: 0o755 });
  return () => rename(`${path}.before`, path);
}

/** Makes a commit of the integration branch's files that no branch holds, and returns it. */
export function looseCommit(root: string): Promise<string> {
  return git(["commit-tree", `${INTEGRATION_REF}^{tree}`, "-p", INTEGRATION_REF, "-m", "other"], root);
}

/**
 * REQ-010/S-1 as `fx story start` leaves it, then a changed source file and a new test file, both uncommitted. It is made
 * without the specs gate, so it needs no sandbox and runs on every platform. `PATH` and `TZ` are stubbed: the caller calls
 * `vi.unstubAllEnvs` after each test.
 */
export async function withIdentityRepo(fn: (repo: IdentityRepo) => Promise<void>): Promise<void> {
  const parent = await realpath(await mkdtemp(join(tmpdir(), "fx-identity-")));
  try {
    const root = join(parent, "demo");
    const worktree = join(parent, "demo.worktrees", "REQ-010-S-1");
    const outside = join(parent, "outside");
    const bin = join(parent, "bin");
    const profile = withoutTestChecks(await readFile(join(repoRoot, ".factory", "profiles", "node-ts.yaml"), "utf8"));
    const files = { ...PROJECT_FILES, ".gitignore": "node_modules/\nignored/\n", ".factory/profiles/node-ts.yaml": profile };
    for (const [path, text] of Object.entries(files)) await put(root, path, text);
    await git(["init", "-q", "-b", "main"], root);
    await git(["config", "user.name", "Ada"], root);
    await git(["config", "user.email", "ada@example.com"], root);
    await git(["add", "-A"], root);
    await git(["commit", "-q", "-m", "initial"], root);
    await put(root, "node_modules/.pnpm/lock.yaml", "lockfileVersion: '9.0'\n");
    await put(root, "node_modules/.modules.yaml", "layoutVersion: 5\n");
    await put(root, "node_modules/dep/index.js", "export {};\n");
    await put(root, "packages/kernel/node_modules/dep/index.js", "export {};\n");
    await put(outside, "one/file.txt", "same\n");
    await put(outside, "two/file.txt", "same\n");

    const realGit = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
    await mkdir(bin);
    await writeFile(join(bin, "git"), `#!/bin/sh\nexec "${realGit}" "$@"\n`, { mode: 0o755 });
    await writeFile(join(bin, "pnpm"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
    vi.stubEnv("PATH", `${bin}${delimiter}${process.env["PATH"] ?? ""}`);
    vi.stubEnv("TZ", "UTC");

    await git(["branch", "fx/REQ-010/integration", "main"], root);
    await git(["worktree", "add", "-q", "-b", `fx/${TARGET}`, worktree, "fx/REQ-010/integration"], root);
    await linkDependencies(root, worktree);
    await put(worktree, CHANGED_SOURCE, 'export const name = "changed";\n');
    await put(worktree, RED_TEST_FILE, RED_TEST);
    await put(worktree, "ignored/output.txt", "one\n");
    await put(worktree, "node_modules/own/index.js", "export const own = 1;\n");
    await symlink(join(outside, "one"), join(worktree, "link"));

    const context = await openStory(root, TARGET);
    if (!("names" in context)) throw new Error(`the story does not open: ${JSON.stringify(context)}`);
    await fn({ root, worktree, outside, bin, context });
  } finally {
    removeLocked(parent);
  }
}
