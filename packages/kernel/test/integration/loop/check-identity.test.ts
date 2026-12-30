import { execFileSync } from "node:child_process";
import { chmod, lstat, mkdir, readdir, readFile, rename, rm, stat, symlink, unlink, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { checkIdentity, removeToolCaches } from "../../../src/loop/check-identity.ts";
import type { StoryContext } from "../../../src/loop/story-context.ts";
import { commitAll } from "../../../src/loop/worktree.ts";
import { differingPart, IDENTITY_PARTS, type CheckIdentity, type IdentityPart } from "../../../src/story/check-identity.ts";
import { CHANGED_SOURCE, INTEGRATION_REF, looseCommit, replaceProgram, rewrite, withIdentityRepo, type Undo } from "../../support/identity-repo.ts";
import { put } from "../../support/link-repo.ts";
import { git, STORY } from "../../support/story-repo.ts";

afterEach(() => {
  vi.unstubAllEnvs();
});

interface Change {
  readonly what: string;
  /** The part that must differ; left out when the identity must stay the same. */
  readonly part?: IdentityPart;
  readonly make: () => Promise<Undo>;
}

async function identityOf(context: StoryContext): Promise<CheckIdentity> {
  const identity = await checkIdentity(context);
  if (identity === undefined) throw new Error("checkIdentity cannot tell");
  return identity;
}

/** Makes each change from the same start, which its undo must give back. */
async function expectParts(context: StoryContext, changes: readonly Change[]): Promise<void> {
  const start = await identityOf(context);
  for (const { what, part, make } of changes) {
    const undo = await make();
    expect(differingPart(start, await identityOf(context)), what).toBe(part);
    await undo();
    expect(differingPart(start, await identityOf(context)), `${what}, undone`).toBeUndefined();
  }
}

const exists = (path: string): Promise<boolean> => lstat(path).then(() => true, () => false);

/** Every path under `folder`, without following links. */
const tree = async (folder: string): Promise<string[]> => (await readdir(folder, { recursive: true })).sort();

async function makeFile(folder: string, path: string, text: string): Promise<Undo> {
  await put(folder, path, text);
  return () => rm(join(folder, path));
}

describe("the identity of what a check reads", () => {
  it("REQ-081/S-1/AC-1 stays the same when only a modification time changes, and when the checked files are committed", async () => {
    await withIdentityRepo(async ({ worktree, context }) => {
      const first = await identityOf(context);
      expect(Object.keys(first).sort()).toEqual([...IDENTITY_PARTS].sort());
      for (const part of IDENTITY_PARTS) expect(first[part], part).toMatch(/^(sha256:)?[0-9a-f]{64}$/);
      await utimes(join(worktree, CHANGED_SOURCE), new Date(1_000_000_000_000), new Date(1_000_000_000_000));
      expect(differingPart(first, await identityOf(context))).toBeUndefined();
      const head = await git(["rev-parse", "HEAD"], worktree);
      await commitAll(worktree, "the checked files");
      expect(await git(["rev-parse", "HEAD"], worktree)).not.toBe(head);
      expect(differingPart(first, await identityOf(context))).toBeUndefined();
    });
  });

  it("REQ-081/S-1/AC-2 sees any change of a file, an ignored one and one of node_modules included", async () => {
    await withIdentityRepo(async ({ worktree, outside, context }) => {
      const source = join(worktree, CHANGED_SOURCE);
      const link = join(worktree, "link");
      await expectParts(context, [
        {
          what: "one byte of a tracked file, with the same size and modification time",
          part: "files",
          make: async () => {
            const { atime, mtime } = await stat(source);
            const undo = await rewrite(source, (await readFile(source, "utf8")).replace("changed", "changes"));
            await utimes(source, atime, mtime);
            return undo;
          },
        },
        { what: "a new untracked file", part: "files", make: () => makeFile(worktree, "packages/kernel/src/new.ts", "export {};\n") },
        { what: "a file of an ignored folder", part: "files", make: () => rewrite(join(worktree, "ignored/output.txt"), "two\n") },
        { what: "a file of node_modules", part: "files", make: () => rewrite(join(worktree, "node_modules/own/index.js"), "export const own = 2;\n") },
        {
          what: "the executable bit",
          part: "files",
          make: async () => {
            await chmod(source, 0o755);
            return () => chmod(source, 0o644);
          },
        },
        {
          what: "another target of a link, with the same content behind it",
          part: "files",
          make: async () => {
            await unlink(link);
            await symlink(join(outside, "two"), link);
            return async () => {
              await unlink(link);
              await symlink(join(outside, "one"), link);
            };
          },
        },
      ]);
    });
  });

  it("REQ-081/S-1/AC-2 never follows a link, and tells a link from a file that holds the text of its target", async () => {
    await withIdentityRepo(async ({ worktree, outside, context }) => {
      const link = join(worktree, "link");
      await expectParts(context, [
        { what: "a file behind a link", make: () => rewrite(join(outside, "one/file.txt"), "other\n") },
        {
          what: "a file in place of the link",
          part: "files",
          make: async () => {
            await unlink(link);
            await writeFile(link, join(outside, "one"));
            return async () => {
              await unlink(link);
              await symlink(join(outside, "one"), link);
            };
          },
        },
      ]);
    });
  });

  it("REQ-081/S-1/AC-3 sees the integration branch, the environment, the settings, the dependencies and the tools change", async () => {
    await withIdentityRepo(async ({ root, bin, context }) => {
      const base = await git(["rev-parse", INTEGRATION_REF], root);
      const moved = await looseCommit(root);
      const project = join(root, ".factory/project.yaml");
      const projectText = await readFile(project, "utf8");
      const program = await readFile(join(bin, "git"), "utf8");
      await expectParts(context, [
        {
          what: "the integration branch",
          part: "base",
          make: async () => {
            await git(["update-ref", INTEGRATION_REF, moved], root);
            return async () => {
              await git(["update-ref", INTEGRATION_REF, base], root);
            };
          },
        },
        {
          what: "TZ",
          part: "environment",
          make: () => {
            vi.stubEnv("TZ", "Asia/Tokyo");
            return Promise.resolve(() => {
              vi.stubEnv("TZ", "UTC");
              return Promise.resolve();
            });
          },
        },
        { what: ".factory/project.yaml", part: "settings", make: () => rewrite(project, `${projectText}# changed\n`) },
        { what: "lock.yaml", part: "dependencies", make: () => rewrite(join(root, "node_modules/.pnpm/lock.yaml"), "lockfileVersion: '9.1'\n") },
        { what: "git", part: "tools", make: () => replaceProgram(join(bin, "git"), `${program}# another file\n`) },
      ]);
    });
  });

  it("REQ-081/S-1/AC-3 sees each other settings and dependency file change, and counts a missing one as absent", async () => {
    await withIdentityRepo(async ({ root, context }) => {
      const appended = (path: string, part: IdentityPart): Change => ({
        what: path,
        part,
        make: async () => rewrite(join(root, path), `${await readFile(join(root, path), "utf8")}# changed\n`),
      });
      const modules = join(root, "node_modules/.modules.yaml");
      await expectParts(context, [
        appended(STORY, "settings"),
        appended(".factory/profiles/node-ts.yaml", "settings"),
        appended(".factory/rules/TST-001.md", "settings"),
        appended(".git/config", "settings"),
        appended(".git/info/exclude", "settings"),
        { what: "a new info/attributes", part: "settings", make: () => makeFile(root, ".git/info/attributes", "# none\n") },
        appended("node_modules/.modules.yaml", "dependencies"),
        {
          what: "no .modules.yaml",
          part: "dependencies",
          make: async () => {
            await rename(modules, `${modules}.before`);
            return () => rename(`${modules}.before`, modules);
          },
        },
      ]);
    });
  });

  it("REQ-081/S-1/AC-3 reads neither a tag named as the integration branch nor a variable no sandboxed command receives", async () => {
    await withIdentityRepo(async ({ root, context }) => {
      const other = await looseCommit(root);
      const start = await identityOf(context);
      await git(["tag", "fx/REQ-010/integration", other], root);
      vi.stubEnv("FX_IDENTITY_PROBE", "1");
      expect(differingPart(start, await identityOf(context))).toBeUndefined();
    });
  });

  it("REQ-081/S-1/AC-4 removes the tool caches and the empty folders, and gives the identity taken without them", async () => {
    await withIdentityRepo(async ({ worktree, outside, context }) => {
      await put(outside, "cache/kept.txt", "kept\n");
      await put(outside, "x/node_modules/.vite/kept.txt", "kept\n");
      await mkdir(join(outside, "x/empty"));
      await symlink(join(outside, "x"), join(worktree, "packages/x"));
      const theirs = await tree(outside);
      const clean = await identityOf(context);

      await put(worktree, "node_modules/.vite/vitest/results.json", "{}\n");
      await symlink(join(outside, "cache"), join(worktree, "packages/kernel/node_modules/.vitest-cache"));
      await mkdir(join(worktree, ".fx"));
      await mkdir(join(worktree, "hollow/inner"), { recursive: true });
      expect(await removeToolCaches(worktree)).toBe(true);

      for (const path of ["node_modules/.vite", "packages/kernel/node_modules/.vitest-cache", ".fx", "hollow/inner", "hollow"]) {
        expect(await exists(join(worktree, path)), path).toBe(false);
      }
      expect(await tree(outside)).toEqual(theirs);
      expect(await readFile(join(outside, "cache/kept.txt"), "utf8")).toBe("kept\n");
      expect(differingPart(clean, await identityOf(context))).toBeUndefined();
    });
  });

  it("REQ-081/S-1/AC-4 removes every tool cache by itself before it reads, and enters no node_modules that is a link", async () => {
    await withIdentityRepo(async ({ worktree, outside, context }) => {
      await put(outside, "modules/.vite/kept.txt", "kept\n");
      await put(worktree, "packages/y/index.ts", "export {};\n");
      await symlink(join(outside, "modules"), join(worktree, "packages/y/node_modules"));
      const clean = await identityOf(context);
      const caches = [".vitest", "node_modules/.vite", "node_modules/.vite-temp", "node_modules/.vitest", "packages/kernel/node_modules/.vitest-cache"];
      for (const cache of caches) await put(worktree, `${cache}/deep/file`, "cache\n");
      expect(differingPart(clean, await identityOf(context))).toBeUndefined();
      for (const cache of caches) expect(await exists(join(worktree, cache)), cache).toBe(false);
      expect(await readFile(join(outside, "modules/.vite/kept.txt"), "utf8")).toBe("kept\n");
    });
  });

  it("REQ-081/S-1/AC-4 keeps and compares a folder with the name of a cache that stands elsewhere", async () => {
    await withIdentityRepo(async ({ worktree, context }) => {
      const kept = ["docs/.vitest/file", ".vite/file", "node_modules/own/.vite/file"];
      for (const path of kept) await put(worktree, path, "one\n");
      expect(await removeToolCaches(worktree)).toBe(true);
      await expectParts(context, kept.map((path) => ({ what: path, part: "files", make: () => rewrite(join(worktree, path), "two\n") })));
    });
  });

  it("REQ-081/S-1/AC-5 cannot tell when a file cannot be read, for a named pipe, and when a cache cannot be removed", async () => {
    await withIdentityRepo(async ({ worktree, context }) => {
      const start = await identityOf(context);

      const closed = join(worktree, "ignored/closed.txt");
      await writeFile(closed, "closed\n");
      await chmod(closed, 0o000);
      expect(await checkIdentity(context), "a file without read permission").toBeUndefined();
      await rm(closed);

      const pipe = join(worktree, "ignored/pipe");
      execFileSync("mkfifo", [pipe]);
      expect(await checkIdentity(context), "a named pipe").toBeUndefined();
      await rm(pipe);

      const locked = join(worktree, "node_modules/.vitest/locked");
      await put(locked, "file", "cache\n");
      await chmod(locked, 0o500);
      expect(await checkIdentity(context), "a cache that stays").toBeUndefined();
      expect(await removeToolCaches(worktree)).toBe(false);
      expect(await readFile(join(locked, "file"), "utf8")).toBe("cache\n");
      await chmod(locked, 0o700);
      expect(await removeToolCaches(worktree)).toBe(true);
      expect(differingPart(start, await identityOf(context))).toBeUndefined();
    });
  });

  it("REQ-081/S-1/AC-5 cannot tell when a folder cannot be opened, git fails or a tool is not found", async () => {
    await withIdentityRepo(async ({ root, worktree, bin, context }) => {
      const start = await identityOf(context);

      const closed = join(worktree, "ignored/closed");
      await put(closed, "file", "closed\n");
      await chmod(closed, 0o000);
      expect(await checkIdentity(context), "a folder that cannot be opened").toBeUndefined();
      await chmod(closed, 0o700);
      await rm(closed, { recursive: true });

      const base = await git(["rev-parse", INTEGRATION_REF], root);
      await git(["update-ref", "-d", INTEGRATION_REF], root);
      expect(await checkIdentity(context), "no integration branch").toBeUndefined();
      await git(["update-ref", INTEGRATION_REF, base], root);
      expect(differingPart(start, await identityOf(context))).toBeUndefined();

      vi.stubEnv("PATH", bin);
      expect(await checkIdentity(context), "both tools in the one folder of PATH").toBeDefined();
      await rm(join(bin, "pnpm"));
      expect(await checkIdentity(context), "no pnpm").toBeUndefined();
    });
  });

  it("REQ-081/S-1/AC-5 still tells when only an empty folder cannot be removed", async () => {
    await withIdentityRepo(async ({ worktree, context }) => {
      const start = await identityOf(context);
      const shut = join(worktree, "shut");
      await mkdir(join(shut, "empty"), { recursive: true });
      await chmod(shut, 0o500);
      expect(await removeToolCaches(worktree)).toBe(true);
      expect(await exists(join(shut, "empty"))).toBe(true);
      expect(differingPart(start, await identityOf(context))).toBeUndefined();
    });
  });
});
