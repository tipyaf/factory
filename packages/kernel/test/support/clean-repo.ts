import { mkdir, mkdtemp, readFile, realpath, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { removeLocked } from "./locked-folders.ts";
import { refsOf, withOrigin, type Origin } from "./origin-repo.ts";
import { commitOnto, mergeOnto, setBranch } from "./state-branch.ts";
import { git, PROJECT_FILES } from "./story-repo.ts";
import { repoRoot } from "./temp-workspace.ts";

/** REQ-080/S-1: a repository whose main branch holds the landed stories of REQ-010, with their branches still there. */

export const INTEGRATION = "fx/REQ-010/integration";

export function branchOf(story: string): string {
  return `fx/REQ-010/${story}`;
}

/** The file that the commit of a story adds. */
export function fileOf(story: string): string {
  return `packages/kernel/src/${story.toLowerCase()}.ts`;
}

export interface CleanRepo {
  /** The main checkout, by its real path. */
  readonly root: string;
  readonly origin: Origin;
  /** Checks the branch of a story out in `<repo>.worktrees/REQ-010-<story>` and returns that folder. */
  addWorktree(story: string): Promise<string>;
}

export interface CleanRepoOptions {
  readonly stories: readonly string[];
  /** False: the request is merged into the local main branch only. */
  readonly pushed?: boolean;
  /** Files of the first commit, beside the project files. */
  readonly files?: Readonly<Record<string, string>>;
  /** Links of the first commit: the name of each and what it points to. */
  readonly links?: Readonly<Record<string, string>>;
}

/** Lands each story on the integration branch as the kernel does, then merges that branch into `main`, checked out in `root`. */
async function landRequest(root: string, stories: readonly string[]): Promise<void> {
  const base = await git(["rev-parse", "main"], root);
  let integration = base;
  for (const story of stories) {
    const tip = await commitOnto(root, base, { [fileOf(story)]: "export const n = 1;\n" }, `feat(REQ-010/${story}): green`);
    await setBranch(root, branchOf(story), tip);
    integration = await mergeOnto(root, integration, tip, `land(REQ-010/${story})`);
  }
  await setBranch(root, INTEGRATION, integration);
  await git(["merge", "-q", "--no-ff", "-m", "Merge REQ-010", INTEGRATION], root);
}

/** Runs `fn` on a fresh repository and removes it afterwards, its folders without write permission included. */
export async function withCleanRepo(options: CleanRepoOptions, fn: (repo: CleanRepo) => Promise<void>): Promise<void> {
  const parent = await realpath(await mkdtemp(join(tmpdir(), "fx-clean-")));
  const root = join(parent, "demo");
  try {
    const files = {
      ...PROJECT_FILES,
      ".gitignore": "node_modules/\n.vitest/\n.env\n",
      ".factory/profiles/node-ts.yaml": await readFile(join(repoRoot, ".factory", "profiles", "node-ts.yaml"), "utf8"),
      ...options.files,
    };
    for (const [path, text] of Object.entries(files)) {
      await mkdir(dirname(join(root, path)), { recursive: true });
      await writeFile(join(root, path), text);
    }
    for (const [path, target] of Object.entries(options.links ?? {})) await symlink(target, join(root, path));
    await git(["init", "-q", "-b", "main"], root);
    await git(["config", "user.name", "Ada"], root);
    await git(["config", "user.email", "ada@example.com"], root);
    await git(["add", "-A"], root);
    await git(["commit", "-q", "-m", "initial"], root);
    if (options.pushed !== false) await landRequest(root, options.stories);
    const origin = await withOrigin(root);
    if (options.pushed === false) await landRequest(root, options.stories);
    await fn({
      root,
      origin,
      async addWorktree(story) {
        const path = join(`${root}.worktrees`, `REQ-010-${story}`);
        await git(["worktree", "add", "-q", path, branchOf(story)], root);
        return path;
      },
    });
  } finally {
    removeLocked(parent);
  }
}

/** Commits in the worktree, then takes the commit off its branch: only the reflog of its `HEAD` names it. */
export async function reflogOnlyCommit(worktree: string): Promise<string> {
  await git(["commit", "-q", "--allow-empty", "-m", "put aside"], worktree);
  const commit = await git(["rev-parse", "HEAD"], worktree);
  await git(["reset", "-q", "--hard", "HEAD~1"], worktree);
  return commit;
}

/** As `reflogOnlyCommit`, with a commit signed by a stand-in of gpg, which finds every signature good; git then shows the signatures in its logs. */
export async function signedReflogCommit(root: string, worktree: string): Promise<string> {
  const gpg = join(root, "..", "gpg");
  const lines = [
    "#!/bin/sh",
    // Reads what git writes to it: git fails on the closed pipe when gpg ends first.
    "cat > /dev/null",
    'case "$*" in *--verify*) echo "gpg: Good signature" >&2; echo "[GNUPG:] GOODSIG 1234567890ABCDEF Ada"; exit 0;; esac',
    'echo "[GNUPG:] SIG_CREATED " >&2',
    "printf -- '-----BEGIN PGP SIGNATURE-----\\n\\nabc\\n-----END PGP SIGNATURE-----\\n'",
    "",
  ];
  await writeFile(gpg, lines.join("\n"), { mode: 0o755 });
  await git(["config", "gpg.program", gpg], root);
  await git(["config", "log.showSignature", "true"], root);
  await git(["commit", "-q", "-S", "--allow-empty", "-m", "signed and put aside"], worktree);
  const commit = await git(["rev-parse", "HEAD"], worktree);
  await git(["reset", "-q", "--hard", "HEAD~1"], worktree);
  return commit;
}

/** Every ref of the repository and of its remote, and the worktrees git lists. */
export async function stateOf(repo: CleanRepo): Promise<Record<string, unknown>> {
  return { refs: await refsOf(repo.root), remote: await refsOf(repo.origin.bare), worktrees: await git(["worktree", "list", "--porcelain"], repo.root) };
}

/** The branches of the request that are still there, sorted. */
export async function branchesLeft(root: string): Promise<string[]> {
  const text = await git(["for-each-ref", "--format=%(refname:short)", "refs/heads/fx/"], root);
  return text.split("\n").filter((line) => line !== "").sort();
}

export interface ItemLine {
  readonly verb: string;
  readonly kind: string;
  readonly name: string;
  readonly line: string;
}

/** The item lines of an output: the verb, the kind, the name, then the reason. */
export function itemLines(text: string): ItemLine[] {
  return text.split("\n").flatMap((line) => {
    const match = /^(remove|keep)\s+(worktree|story-branch|integration-branch)\s+(\S+)/.exec(line);
    const [, verb, kind, name] = match ?? [];
    return verb === undefined || kind === undefined || name === undefined ? [] : [{ verb, kind, name: name.replace(/[:,;]$/, ""), line }];
  });
}
