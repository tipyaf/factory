import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { StoryContext } from "../../src/loop/story-context.ts";
import { git } from "./story-repo.ts";

export const LINK_TARGET = "REQ-010/S-1";
export const COMPONENT = "packages/kernel";
export const TRACKED_TEST = `${COMPONENT}/test/unit/a.test.ts`;
export const OUTSIDE_TEXT = "outside\n";
/** Bytes that are no UTF-8 text. */
export const BINARY = Buffer.from([0x00, 0xff, 0xfe, 0x80, 0x0a]);

export interface LinkRepo {
  readonly parent: string;
  /** The main checkout. */
  readonly root: string;
  readonly worktree: string;
  /** A folder beside the main checkout, which holds `target.txt` alone. */
  readonly outside: string;
  /** The file no kernel step may change. */
  readonly target: string;
  readonly context: StoryContext;
}

const FILES: Readonly<Record<string, string>> = {
  "docs/.gitignore": "*.tmp\n",
  "docs/notes.md": "notes\n",
  "src/a.ts": "export const a = 1;\n",
  [TRACKED_TEST]: `it("${LINK_TARGET}/AC-1 a", () => {});\n`,
};

export async function put(folder: string, path: string, content: string | Buffer): Promise<void> {
  await mkdir(dirname(join(folder, path)), { recursive: true });
  await writeFile(join(folder, path), content);
}

/** A small repository with a story worktree and a folder outside of both, all in one temporary folder removed at the end. No agent and no sandbox. */
export async function withLinkRepo(fn: (repo: LinkRepo) => Promise<void>): Promise<void> {
  const parent = await realpath(await mkdtemp(join(tmpdir(), "fx-links-")));
  try {
    const root = join(parent, "demo");
    const outside = join(parent, "outside");
    const worktree = join(parent, "demo.worktrees", "REQ-010-S-1");
    for (const [path, text] of Object.entries(FILES)) await put(root, path, text);
    await put(root, "docs/data.bin", BINARY);
    await symlink("src/a.ts", join(root, "tracked-link"));
    await git(["init", "-q", "-b", "main"], root);
    await writeFile(join(root, ".git", "info", "exclude"), ".fx\nnode_modules\n");
    await git(["config", "user.name", "Ada"], root);
    await git(["config", "user.email", "ada@example.com"], root);
    await git(["add", "-A"], root);
    await git(["commit", "-q", "-m", "initial"], root);
    await git(["worktree", "add", "-q", "-b", `fx/${LINK_TARGET}`, worktree], root);
    await put(outside, "target.txt", OUTSIDE_TEXT);
    const names = { worktree, storyBranch: `fx/${LINK_TARGET}`, integrationBranch: "main" };
    const context = { root, target: LINK_TARGET, names, componentPath: COMPONENT, config: { level: "L1", diagnose: false } } as unknown as StoryContext;
    await fn({ parent, root, worktree, outside, target: join(outside, "target.txt"), context });
  } finally {
    await rm(parent, { recursive: true, force: true });
  }
}

export const textOf = (path: string): Promise<string | undefined> => readFile(path, "utf8").catch(() => undefined);
