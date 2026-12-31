import { execFileSync } from "node:child_process";
import { chmod, lstat, mkdir, readdir, readFile, rename, rm, stat, symlink, unlink, utimes, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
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
      // A submodule that is not populated: its empty folder is what `git worktree add` leaves.
      await mkdir(join(worktree, "vendor/lib"), { recursive: true });
      await git(["update-index", "--add", "--cacheinfo", `160000,${await git(["rev-parse", "HEAD"], worktree)},vendor/lib`], worktree);
      await commitAll(worktree, "the files of the story and a submodule");
      const theirs = await tree(outside);
      const clean = await identityOf(context);

      await put(worktree, "node_modules/.vite/vitest/results.json", "{}\n");
      await symlink(join(outside, "cache"), join(worktree, "packages/kernel/node_modules/.vitest-cache"));
      await mkdir(join(worktree, ".fx"));
      await mkdir(join(worktree, "hollow/inner"), { recursive: true });
      expect(await git(["status", "--porcelain"], worktree)).toBe("");
      expect(await removeToolCaches(worktree)).toBe(true);
      expect(await git(["status", "--porcelain"], worktree)).toBe("");
      expect(await exists(join(worktree, "vendor/lib"))).toBe(true);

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

      const modules = join(worktree, "packages/z/node_modules");
      await put(modules, ".vite/file", "cache\n");
      await chmod(modules, 0o300);
      const answer = await removeToolCaches(worktree);
      await chmod(modules, 0o700);
      const stays = await exists(join(modules, ".vite/file"));
      expect({ answer, stays }, "a cache of a node_modules folder that cannot be opened").not.toEqual({ answer: true, stays: true });
      expect(await removeToolCaches(worktree)).toBe(true);
      expect(await exists(join(modules, ".vite"))).toBe(false);
      expect(differingPart(start, await identityOf(context))).toBeUndefined();
    });
  });

  it("REQ-081/S-1/AC-5 cannot tell when a folder cannot be opened, git fails or a tool is not found", async () => {
    await withIdentityRepo(async ({ root, worktree, outside, bin, context }) => {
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

      // Without the list of the index, an empty folder may be a submodule's.
      await mkdir(join(worktree, "hollow"));
      const mend = await rewrite(resolve(worktree, await git(["rev-parse", "--git-path", "index"], worktree)), "no index\n");
      expect(await removeToolCaches(worktree), "git cannot list the index").toBe(false);
      expect(await exists(join(worktree, "hollow"))).toBe(true);
      await mend();

      const program = join(bin, "git");
      const called = join(outside, "status-called");
      const failing = `case " $* " in *" status "*) : > "${called}"; echo "fatal: status" >&2; exit 128;; esac\nexec `;
      const undoProgram = await replaceProgram(program, (await readFile(program, "utf8")).replace("exec ", () => failing));
      const told = (await checkIdentity(context)) !== undefined;
      expect({ called: await exists(called), told }, "git status fails").not.toEqual({ called: true, told: true });
      await undoProgram();

      // The base has another tree than HEAD once the story is committed: without it, git cannot list the changed files.
      await commitAll(worktree, "the checked files");
      const baseTree = await git(["rev-parse", `${INTEGRATION_REF}^{tree}`], root);
      const object = join(root, ".git/objects", baseTree.slice(0, 2), baseTree.slice(2));
      await rename(object, `${object}.before`);
      await expect(git(["diff", "--name-only", `${INTEGRATION_REF}...HEAD`], worktree)).rejects.toThrow("failed");
      expect(await checkIdentity(context), "git diff fails").toBeUndefined();
      await rename(`${object}.before`, object);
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

  it("REQ-081/S-1/AC-1 stays the same when a moved source file is committed", async () => {
    await withIdentityRepo(async ({ worktree, context }) => {
      const source = join(worktree, CHANGED_SOURCE);
      // Close enough to the committed text for git to call it a rename.
      await writeFile(source, `${await git(["show", `HEAD:${CHANGED_SOURCE}`], worktree)}\n`);
      await rename(source, join(worktree, "packages/kernel/src/moved.ts"));
      const before = await identityOf(context);
      await commitAll(worktree, "the checked files");
      expect(differingPart(before, await identityOf(context))).toBeUndefined();
    });
  });

  it("REQ-081/S-1/AC-1 stays the same when the deletion of a file the story had added is committed", async () => {
    await withIdentityRepo(async ({ worktree, context }) => {
      await put(worktree, "packages/kernel/src/extra.ts", "export const extra = 1;\n");
      await commitAll(worktree, "green");
      await rm(join(worktree, "packages/kernel/src/extra.ts"));
      const before = await identityOf(context);
      await commitAll(worktree, "the checked files");
      expect(differingPart(before, await identityOf(context))).toBeUndefined();
    });
  });

  it("REQ-081/S-1/AC-7 sees each other settings source, the modules file, pnpm and the merge base change", async () => {
    await withIdentityRepo(async ({ root, worktree, bin, context }) => {
      expect(context.rules).toContain("TST-001");
      // There before the start, so that it is its content that counts, not that it exists.
      await put(root, ".git/info/attributes", "# none\n");
      const added = async (path: string, line: string): Promise<Undo> => rewrite(join(root, path), `${await readFile(join(root, path), "utf8")}${line}\n`);
      const story = await readFile(join(root, STORY), "utf8");
      const program = await readFile(join(bin, "pnpm"), "utf8");
      await expectParts(context, [
        { what: "one byte of the story file", part: "settings", make: () => rewrite(join(root, STORY), story.replace("Double and half.", "Double and halt.")) },
        { what: "the stack profile", part: "settings", make: () => added(".factory/profiles/node-ts.yaml", "# changed") },
        { what: "the rule file", part: "settings", make: () => added(".factory/rules/TST-001.md", "Changed.") },
        {
          what: "a new key of config",
          part: "settings",
          make: async () => {
            const config = join(root, ".git/config");
            const undo = await rewrite(config, await readFile(config, "utf8"));
            await git(["config", "fx.probe", "1"], root);
            return undo;
          },
        },
        { what: "a line of info/attributes", part: "settings", make: () => added(".git/info/attributes", "no-such-file -diff") },
        { what: "a line of info/exclude", part: "settings", make: () => added(".git/info/exclude", "no-such-file") },
        { what: ".modules.yaml", part: "dependencies", make: () => added("node_modules/.modules.yaml", "# changed") },
        { what: "pnpm", part: "tools", make: () => replaceProgram(join(bin, "pnpm"), `${program}# another file\n`) },
      ]);

      // The integration branch goes one commit ahead of the story branch.
      const tip = await looseCommit(root);
      await git(["update-ref", INTEGRATION_REF, tip], root);
      const head = await git(["rev-parse", "HEAD"], worktree);
      expect(await git(["rev-list", "--count", `HEAD..${INTEGRATION_REF}`], worktree)).toBe("1");
      await expectParts(context, [
        {
          what: "the merge base alone",
          part: "base",
          make: async () => {
            await git(["merge", "-q", "-s", "ours", "--no-edit", INTEGRATION_REF], worktree);
            expect(await git(["merge-base", "HEAD", INTEGRATION_REF], worktree)).toBe(tip);
            expect(await git(["rev-parse", INTEGRATION_REF], worktree)).toBe(tip);
            return async () => {
              await git(["reset", "-q", "--soft", head], worktree);
            };
          },
        },
      ]);
    });
  });

  it("REQ-081/S-1/AC-2 sees the executable bit of the owner alone, and a link target whose bytes are no UTF-8 text", async () => {
    await withIdentityRepo(async ({ worktree, context }) => {
      const script = join(worktree, "ignored/run.sh");
      await writeFile(script, "#!/bin/sh\nexit 0\n");
      await chmod(script, 0o655);
      const link = join(worktree, "ignored/link");
      await symlink(Buffer.from([0x61, 0xff]), link);
      await expectParts(context, [
        {
          what: "the executable bit of the owner, where the group and the others have theirs",
          part: "files",
          make: async () => {
            await chmod(script, 0o755);
            return () => chmod(script, 0o655);
          },
        },
        {
          what: "another target that differs in a byte that is no UTF-8 text",
          part: "files",
          make: async () => {
            await unlink(link);
            await symlink(Buffer.from([0x61, 0xfe]), link);
            return async () => {
              await unlink(link);
              await symlink(Buffer.from([0x61, 0xff]), link);
            };
          },
        },
      ]);
    });
  });
});
