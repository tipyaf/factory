import { chmod, lstat, mkdir, readdir, readFile, readlink, rm, stat, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { restoreOutOfScope, takeSnapshot } from "../../../src/loop/scope.ts";
import { BINARY, OUTSIDE_TEXT, put, textOf, withLinkRepo, type LinkRepo } from "../../support/link-repo.ts";

const WRITABLE = [".fx/review.yaml"];

/** The kernel's snapshot, then `run` in place of an agent, then the kernel's restore. */
async function around(repo: LinkRepo, run: () => Promise<void>, writable: readonly string[] = WRITABLE): Promise<string[]> {
  const before = await takeSnapshot(repo.worktree);
  await run();
  return restoreOutOfScope(repo.context, () => "2026-01-01T00:00:00.000Z", before, writable, "reviewer");
}

async function untouched(repo: LinkRepo): Promise<void> {
  expect(await readdir(repo.outside)).toEqual(["target.txt"]);
  expect(await readFile(repo.target, "utf8")).toBe(OUTSIDE_TEXT);
}

const isFile = (path: string): Promise<boolean> => lstat(path).then((info) => info.isFile(), () => false);

describe("the restore after a run stays inside the worktree (hotfix after checkpoint A2)", () => {
  it("puts a file back in place of the link that replaced it", async () => {
    await withLinkRepo(async (repo) => {
      const file = join(repo.worktree, "note.txt");
      await writeFile(file, "kept\n");
      const paths = await around(repo, async () => {
        await rm(file);
        await symlink(repo.target, file);
      });
      await untouched(repo);
      expect(paths).toEqual(["note.txt"]);
      expect(await isFile(file)).toBe(true);
      expect(await textOf(file)).toBe("kept\n");
    });
  });

  it("puts a file back when a link replaced the folder that holds it", async () => {
    await withLinkRepo(async (repo) => {
      await put(repo.worktree, "d/e/new.txt", "kept\n");
      // Ignore files come back first, before the link that stands for their folder is removed.
      await put(repo.worktree, "d/e/.gitignore", "*.tmp\n");
      await mkdir(join(repo.outside, "e"));
      const paths = await around(repo, async () => {
        await rm(join(repo.worktree, "d"), { recursive: true });
        await symlink(repo.outside, join(repo.worktree, "d"));
      });
      expect(await readdir(join(repo.outside, "e"))).toEqual([]);
      expect(await readFile(repo.target, "utf8")).toBe(OUTSIDE_TEXT);
      expect(paths).toContain("d/e/new.txt");
      expect((await lstat(join(repo.worktree, "d"))).isDirectory()).toBe(true);
      expect(await textOf(join(repo.worktree, "d/e/new.txt"))).toBe("kept\n");
      expect(await textOf(join(repo.worktree, "d/e/.gitignore"))).toBe("*.tmp\n");
    });
  });

  it("removes nothing outside when a deleted file comes back under a linked folder", async () => {
    await withLinkRepo(async (repo) => {
      await rm(join(repo.worktree, "docs/.gitignore"));
      await put(repo.outside, ".gitignore", "theirs\n");
      await around(repo, async () => {
        await rm(join(repo.worktree, "docs"), { recursive: true });
        await symlink(repo.outside, join(repo.worktree, "docs"));
      });
      expect(await textOf(join(repo.outside, ".gitignore"))).toBe("theirs\n");
      expect(await textOf(join(repo.worktree, "docs/.gitignore"))).toBeUndefined();
      expect(await textOf(join(repo.worktree, "docs/notes.md"))).toBe("notes\n");
      expect(await readFile(join(repo.worktree, "docs/data.bin"))).toEqual(BINARY);
    });
  });

  it("creates nothing at the target of a link to a missing file", async () => {
    await withLinkRepo(async (repo) => {
      const file = join(repo.worktree, "note.txt");
      await writeFile(file, "kept\n");
      await around(repo, async () => {
        await rm(file);
        await symlink(join(repo.outside, "missing.txt"), file);
      });
      await untouched(repo);
      expect(await isFile(file)).toBe(true);
      expect(await textOf(file)).toBe("kept\n");
    });
  });

  it("removes a link the run added, and never its target", async () => {
    await withLinkRepo(async (repo) => {
      const paths = await around(repo, async () => {
        await symlink(repo.target, join(repo.worktree, "added"));
        await symlink(join(repo.outside, "missing"), join(repo.worktree, "dangling"));
      });
      await untouched(repo);
      expect(paths).toEqual(["added", "dangling"]);
      expect(await lstat(join(repo.worktree, "added")).catch(() => undefined)).toBeUndefined();
      expect(await lstat(join(repo.worktree, "dangling")).catch(() => undefined)).toBeUndefined();
    });
  });

  it("sees a link whose target has the same text as the file it replaced", async () => {
    await withLinkRepo(async (repo) => {
      const file = join(repo.worktree, "note.txt");
      await writeFile(file, OUTSIDE_TEXT);
      const paths = await around(repo, async () => {
        await rm(file);
        await symlink(repo.target, file);
      });
      expect(paths).toEqual(["note.txt"]);
      expect(await isFile(file)).toBe(true);
    });
  });

  it("leaves an ordinary link as it was, and puts back one the run changed", async () => {
    await withLinkRepo(async (repo) => {
      const own = join(repo.worktree, "own-link");
      await symlink("docs/notes.md", own);
      expect(await around(repo, () => Promise.resolve())).toEqual([]);
      expect(await readlink(own)).toBe("docs/notes.md");
      expect(await readlink(join(repo.worktree, "tracked-link"))).toBe("src/a.ts");
      const paths = await around(repo, async () => {
        for (const name of ["own-link", "tracked-link"]) {
          await rm(join(repo.worktree, name));
          await symlink(repo.target, join(repo.worktree, name));
        }
      });
      await untouched(repo);
      expect(paths).toEqual(["own-link", "tracked-link"]);
      expect(await readlink(own)).toBe("docs/notes.md");
      expect(await readlink(join(repo.worktree, "tracked-link"))).toBe("src/a.ts");
    });
  });

  it("puts back the bytes and the mode of a file that is no text", async () => {
    await withLinkRepo(async (repo) => {
      const file = join(repo.worktree, "tool.bin");
      await writeFile(file, BINARY);
      await chmod(file, 0o755);
      await around(repo, () => writeFile(file, "changed"));
      expect(await readFile(file)).toEqual(BINARY);
      expect((await stat(file)).mode & 0o777).toBe(0o755);
    });
  });

  it("leaves an ignore file the run may change, and what it hides, when another change is taken back", async () => {
    await withLinkRepo(async (repo) => {
      const paths = await around(repo, async () => {
        await put(repo.worktree, "docs/.gitignore", "dist/\r\n");
        await put(repo.worktree, "docs/dist/made.js", "made\n");
        await put(repo.worktree, "src/a.ts", "changed\n");
      }, ["docs/.gitignore"]);
      expect(paths).toEqual(["src/a.ts"]);
      const texts = await Promise.all(["docs/.gitignore", "docs/dist/made.js", "src/a.ts"].map((path) => textOf(join(repo.worktree, path))));
      expect(texts).toEqual(["dist/\r\n", "made\n", "export const a = 1;\n"]);
    });
  });

  it("puts a file back in place of a folder, and still restores changes, deletions and additions", async () => {
    await withLinkRepo(async (repo) => {
      const { worktree } = repo;
      await writeFile(join(worktree, "note.txt"), "kept\n");
      await rm(join(worktree, "src/a.ts"));
      const paths = await around(repo, async () => {
        await rm(join(worktree, "note.txt"));
        await put(worktree, "note.txt/inside.txt", "x\n");
        await put(worktree, "src/a.ts/inside.ts", "x\n");
        await writeFile(join(worktree, "docs/notes.md"), "changed\n");
        await rm(join(worktree, "docs/data.bin"));
        await put(worktree, "new/file.txt", "new\n");
      });
      expect(paths).toEqual(expect.arrayContaining(["docs/data.bin", "docs/notes.md", "new/file.txt", "note.txt"]));
      expect(await textOf(join(worktree, "note.txt"))).toBe("kept\n");
      expect(await textOf(join(worktree, "docs/notes.md"))).toBe("notes\n");
      expect(await readFile(join(worktree, "docs/data.bin"))).toEqual(BINARY);
      expect(await isFile(join(worktree, "new/file.txt"))).toBe(false);
      expect(await isFile(join(worktree, "src/a.ts"))).toBe(false);
    });
  });
});
