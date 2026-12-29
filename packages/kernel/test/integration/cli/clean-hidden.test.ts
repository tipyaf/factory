import { appendFile, chmod, mkdir, readdir, readFile, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { linesAbout, withCheckouts } from "../../support/clean-checkout.ts";
import { branchOf, itemLines, withCleanRepo } from "../../support/clean-repo.ts";
import { output } from "../../support/schedule-guard.ts";
import { exists } from "../../support/schedule-lease.ts";
import { fx, git } from "../../support/story-repo.ts";

/** REQ-080: nothing that an examined repository is set to do hides a file or a change from the two commands. */

const FIRST = {
  files: { "docs/a.md": "one two\n", "docs/v.id": "$Id$\n" },
  links: { pointer: "tsconfig.json" },
};

/** Changes `folder`, whose git folder is `gitDir`, and returns the path that a reason must name; undefined where this file system cannot hold the case. */
type Plant = (folder: string, gitDir: string) => Promise<string | undefined>;

async function write(folder: string, path: string, content: string): Promise<string> {
  await mkdir(dirname(join(folder, path)), { recursive: true });
  await writeFile(join(folder, path), content);
  return path;
}

/** A file whose name, or the name of its folder, differs by case only from a tracked one: two files on a disk that tells case apart. */
const twin = (path: string): Plant => async (folder) => ((await exists(join(folder, path.split("/")[0] ?? path))) ? undefined : write(folder, path, "mine\n"));

const attributed = (attributes: string, path: string, content: string): Plant => async (folder, gitDir) => {
  await appendFile(join(gitDir, "info", "attributes"), `${attributes}\n`);
  return write(folder, path, content);
};

const HIDDEN: readonly { readonly why: string; readonly settings: Readonly<Record<string, string>>; readonly plant: Plant }[] = [
  { why: "core.ignoreCase: a file whose name differs by case only", settings: { "core.ignoreCase": "true" }, plant: twin("TSCONFIG.json") },
  { why: "core.ignoreCase: a folder whose name differs by case only", settings: { "core.ignoreCase": "true" }, plant: twin("DOCS/a.md") },
  {
    why: "core.symlinks: a link replaced by a file of the same text",
    settings: { "core.symlinks": "false" },
    plant: async (folder) => {
      await rm(join(folder, "pointer"));
      return write(folder, "pointer", "tsconfig.json");
    },
  },
  {
    why: "core.fileMode: a change of mode",
    settings: { "core.fileMode": "false" },
    plant: async (folder) => {
      await chmod(join(folder, "docs/a.md"), 0o755);
      return "docs/a.md";
    },
  },
  {
    why: "core.ignoreStat, core.checkStat and core.trustctime: an edit of the same size and date",
    settings: { "core.ignoreStat": "true", "core.checkStat": "minimal", "core.trustctime": "false" },
    plant: async (folder) => {
      const before = await stat(join(folder, "docs/a.md"));
      await write(folder, "docs/a.md", "one\ttwo\n");
      await utimes(join(folder, "docs/a.md"), before.atime, before.mtime);
      return "docs/a.md";
    },
  },
  { why: "status.showUntrackedFiles: an untracked file", settings: { "status.showUntrackedFiles": "no" }, plant: (folder) => write(folder, "notes.txt", "mine\n") },
  { why: "core.autocrlf: line endings", settings: { "core.autocrlf": "input" }, plant: (folder) => write(folder, "docs/a.md", "one two\r\n") },
  { why: "the text attribute: line endings", settings: {}, plant: attributed("* text=auto", "docs/a.md", "one two\r\n") },
  { why: "the ident attribute: text typed inside $Id$", settings: {}, plant: attributed("*.id ident", "docs/v.id", "$Id: mine $\n") },
];

/** What a checkout writes through the conversions of git: no change, so it keeps nothing. */
const CONVERTED = { files: { ".gitattributes": "*.bat text eol=crlf\n*.id ident\n", "run.bat": "echo a\n", "docs/v.id": "$Id$\n", "docs/é.txt": "e\n" } };

async function set(repository: string, settings: Readonly<Record<string, string>>): Promise<void> {
  for (const [key, value] of Object.entries(settings)) await git(["config", key, value], repository);
}

/** Spells two tracked names otherwise, where the disk takes both spellings for one file. */
async function respell(folder: string): Promise<void> {
  if (!(await exists(join(folder, "TSCONFIG.json")))) return;
  await rename(join(folder, "tsconfig.json"), join(folder, "TSCONFIG.json"));
  const composed = (await readdir(join(folder, "docs"))).find((name) => name.endsWith(".txt")) ?? "";
  await rename(join(folder, "docs", composed), join(folder, "docs", composed.normalize("NFD")));
}

beforeEach(() => {
  // A machine may set git for every repository: these git and `fx` read the test repositories only.
  vi.stubEnv("GIT_CONFIG_SYSTEM", "/dev/null");
  vi.stubEnv("GIT_CONFIG_GLOBAL", "/dev/null");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("fx clean, whatever the repository is set to hide", () => {
  for (const { why, settings, plant } of HIDDEN) {
    it(`REQ-080/S-1/AC-3 keeps a worktree: ${why}`, async (context) => {
      await withCleanRepo({ ...FIRST, stories: ["S-1"] }, async (repo) => {
        const worktree = await repo.addWorktree("S-1");
        await set(repo.root, settings);
        const named = await plant(worktree, join(repo.root, ".git"));
        if (named === undefined) return context.skip();
        const content = await readFile(join(worktree, named), "utf8");
        for (const args of [["clean"], ["clean", "--apply"]]) {
          const result = await fx(args, repo.root);
          expect(result.code, output(result)).toBe(0);
          const item = itemLines(result.stdout).find(({ kind }) => kind === "worktree");
          expect(item?.verb, output(result)).toBe("keep");
          expect(item?.line).toContain(named);
          expect(await readFile(join(worktree, named), "utf8").catch(() => "deleted")).toBe(content);
        }
      });
    });
  }

  it("REQ-080/S-1/AC-3 removes a worktree that holds what a checkout writes, under names the disk takes for the tracked ones", async () => {
    await withCleanRepo({ ...CONVERTED, stories: ["S-1"] }, async (repo) => {
      const worktree = await repo.addWorktree("S-1");
      expect(await readFile(join(worktree, "run.bat"), "utf8")).toBe("echo a\r\n");
      await respell(worktree);
      const result = await fx(["clean", "--apply"], repo.root);
      expect(result.code, output(result)).toBe(0);
      expect(await exists(worktree), output(result)).toBe(false);
    });
  });

  it("REQ-080/S-1/AC-3 runs no smudge program to compare the files of a worktree", async () => {
    await withCleanRepo({ ...FIRST, stories: ["S-1"] }, async (repo) => {
      const worktree = await repo.addWorktree("S-1");
      const mark = join(repo.root, "..", "smudge-ran");
      await set(repo.root, { "filter.own.smudge": `touch '${mark}'; cat` });
      await appendFile(join(repo.root, ".git", "info", "attributes"), "*.md filter=own\n");
      await write(worktree, "docs/a.md", "mine\n");
      const result = await fx(["clean", "--apply"], repo.root);
      expect(itemLines(result.stdout).find(({ kind }) => kind === "worktree")?.line, output(result)).toContain("docs/a.md");
      expect([await exists(mark), await exists(worktree)]).toEqual([false, true]);
      expect(await git(["rev-parse", "--verify", branchOf("S-1")], repo.root)).not.toBe("");
    });
  });
});

describe("fx clean checkout, whatever the folder is set to hide", () => {
  for (const { why, settings, plant } of HIDDEN) {
    it(`REQ-080/S-2/AC-3 keeps a checkout: ${why}`, async (context) => {
      await withCheckouts(async ({ repo, clone }) => {
        const folder = await clone("spare");
        await set(folder, settings);
        const named = await plant(folder, join(folder, ".git"));
        if (named === undefined) return context.skip();
        const content = await readFile(join(folder, named), "utf8");
        const listed = await fx(["clean", "checkout", folder], repo.root);
        expect(linesAbout(listed, named, /^keep /), output(listed)).not.toEqual([]);
        const result = await fx(["clean", "checkout", folder, "--apply"], repo.root);
        expect(result.code, output(result)).toBe(1);
        expect(await readFile(join(folder, named), "utf8").catch(() => "deleted"), output(result)).toBe(content);
      }, FIRST);
    });
  }

  it("REQ-080/S-2/AC-3 keeps a checkout with a removal of a submodule that is only in its index", async () => {
    await withCheckouts(async ({ repo, clone }) => {
      const folder = await clone("spare");
      const commit = await git(["rev-parse", "HEAD"], folder);
      await git(["switch", "-q", "-c", "with-dep"], folder);
      await git(["update-index", "--add", "--cacheinfo", `160000,${commit},vendor/dep`], folder);
      await git(["commit", "-q", "-m", "dep"], folder);
      await git(["push", "-q", "origin", "with-dep"], folder);
      await git(["rm", "-q", "--cached", "vendor/dep"], folder);
      const result = await fx(["clean", "checkout", folder, "--apply"], repo.root);
      expect(result.code, output(result)).toBe(1);
      expect(output(result)).toContain("vendor/dep");
      expect(await exists(folder)).toBe(true);
    });
  });

  it("REQ-080/S-2/AC-3 removes a checkout that holds what a checkout writes, under names the disk takes for the tracked ones", async () => {
    await withCheckouts(async ({ repo, clone }) => {
      const folder = await clone("spare");
      await respell(folder);
      const result = await fx(["clean", "checkout", folder, "--apply"], repo.root);
      expect(result.code, output(result)).toBe(0);
      expect(await exists(folder), output(result)).toBe(false);
    }, CONVERTED);
  });
});
