import { chmod, lstat, mkdir, readdir, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { discardLeftovers } from "../../../src/loop/discard.ts";
import { protectTests, restoreTests } from "../../../src/loop/integrity.ts";
import { handleQuestion } from "../../../src/loop/question.ts";
import { linkDependencies } from "../../../src/loop/start.ts";
import { storyTestSources } from "../../../src/loop/story-tests.ts";
import { filesUnder, fingerprintFiles } from "../../../src/loop/worktree.ts";
import { git } from "../../support/story-repo.ts";
import { COMPONENT, LINK_TARGET, OUTSIDE_TEXT, put, textOf, TRACKED_TEST, withLinkRepo } from "../../support/link-repo.ts";

const clock = (): string => "2026-01-01T00:00:00.000Z";
const QUESTION = 'format: 1\nquestion: "Which one?"\noptions: ["a", "b"]\ncontext: "x"\n';
const mode = async (path: string): Promise<number> => (await stat(path)).mode & 0o777;

describe("the kernel's steps stay inside the worktree (hotfix after checkpoint A2)", () => {
  it("clears a `.fx` folder that is a link without deleting in its target", async () => {
    await withLinkRepo(async (repo) => {
      await put(repo.outside, "question.yaml", "theirs\n");
      await put(repo.outside, "proofs/keep.txt", "theirs\n");
      await symlink(repo.outside, join(repo.worktree, ".fx"));
      await discardLeftovers(repo.context, clock);
      expect((await readdir(repo.outside)).sort()).toEqual(["proofs", "question.yaml", "target.txt"]);
      expect(await textOf(join(repo.outside, "proofs/keep.txt"))).toBe("theirs\n");
      // Git ignores `.fx`: a link left there would stay in the way of the next run.
      expect(await lstat(join(repo.worktree, ".fx")).catch(() => undefined)).toBeUndefined();
    });
  });

  it("copies what each changed ignore file hid, also when a discard fails on the way and a next one ends it", async () => {
    await withLinkRepo(async (repo) => {
      const { worktree } = repo;
      const files: Readonly<Record<string, string>> = { ".gitignore": "*.log\n", "gone/.gitignore": "!kept.log\n", "gone/a.txt": "a\n", "sub/.gitignore": "*.tmp\n", "two/.gitignore": "*.tmp\n" };
      for (const [path, text] of Object.entries(files)) await put(worktree, path, text);
      await git(["add", "-A"], worktree);
      await git(["commit", "-q", "-m", "ignore files"], worktree);
      // Without its exception the file of `gone` is hidden; a file stands for the folder `sub`; the two others hide a file each.
      await rm(join(worktree, "gone/.gitignore"));
      await put(worktree, "gone/kept.log", "kept\n");
      await rm(join(worktree, "sub"), { recursive: true });
      await put(worktree, "sub", "a file\n");
      for (const folder of ["docs", "two"]) {
        await put(worktree, `${folder}/.gitignore`, "mine.csv\n");
        await put(worktree, `${folder}/mine.csv`, `${folder}\n`);
      }
      const copied = async (): Promise<string[]> => (await git(["for-each-ref", "--format=%(refname)", "refs/fx/discarded/"], repo.root)).split("\n");
      // Git can replace nothing in a read-only folder: the error names the copy, since no record does.
      await chmod(join(worktree, "docs"), 0o555);
      await expect(discardLeftovers(repo.context, clock)).rejects.toThrow(/unable to.*git show --stat refs\/fx\/discarded\//s);
      expect(await textOf(join(worktree, "docs/mine.csv"))).toBe("docs\n");
      const [first = ""] = await copied();
      expect(await git(["show", `${first}:sub`], repo.root)).toBe("a file");
      await chmod(join(worktree, "docs"), 0o755);
      await discardLeftovers(repo.context, clock);
      const record: unknown = JSON.parse((await textOf(join(repo.root, ".factory/state/steps.jsonl"))) ?? "");
      const { kept } = record as { kept: string };
      expect(kept).not.toBe(first);
      const texts: string[] = [];
      for (const path of ["docs/mine.csv", "two/mine.csv", "gone/kept.log"]) texts.push(await git(["show", `${kept}:${path}`], repo.root));
      expect(texts).toEqual(["docs", "two", "kept"]);
      expect(await git(["status", "--porcelain"], worktree)).toBe("");
    });
  });

  it("does not read a question through a link", async () => {
    await withLinkRepo(async (repo) => {
      const file = join(repo.outside, "q.yaml");
      await writeFile(file, QUESTION);
      await mkdir(join(repo.worktree, ".fx"));
      await symlink(file, join(repo.worktree, ".fx/question.yaml"));
      expect(await handleQuestion(repo.context, clock, "developer")).toEqual({});
      expect(await textOf(file)).toBe(QUESTION);
      expect(await textOf(join(repo.root, ".factory/state/questions.jsonl"))).toBeUndefined();
      await rm(join(repo.worktree, ".fx"), { recursive: true });
      await symlink(repo.outside, join(repo.worktree, ".fx"));
      await writeFile(join(repo.outside, "question.yaml"), QUESTION);
      expect(await handleQuestion(repo.context, clock, "developer")).toEqual({});
      expect(await textOf(join(repo.outside, "question.yaml"))).toBe(QUESTION);
    });
  });

  it("changes the mode of the test files alone, never of a link's target", async () => {
    await withLinkRepo(async (repo) => {
      await symlink(repo.target, join(repo.worktree, COMPONENT, "test/unit/link.test.ts"));
      await chmod(repo.target, 0o644);
      // The checkout follows the umask of the machine (0600 under 077): the test sets the mode it starts from.
      await chmod(join(repo.worktree, TRACKED_TEST), 0o644);
      await protectTests(repo.context);
      expect(await mode(repo.target)).toBe(0o644);
      expect(await mode(join(repo.worktree, TRACKED_TEST))).toBe(0o444);
      await chmod(repo.target, 0o400);
      await restoreTests(repo.context);
      expect(await mode(repo.target)).toBe(0o400);
      expect(await mode(join(repo.worktree, TRACKED_TEST))).toBe(0o644);
    });
  });

  it("gives a link another fingerprint than the file with the same text", async () => {
    await withLinkRepo(async (repo) => {
      const file = join(repo.worktree, TRACKED_TEST);
      const text = await readFile(file, "utf8");
      const before = await fingerprintFiles(repo.worktree, await filesUnder(repo.worktree, COMPONENT));
      const copy = join(repo.outside, "copy.ts");
      await writeFile(copy, text);
      await rm(file);
      await symlink(copy, file);
      expect(await fingerprintFiles(repo.worktree, [TRACKED_TEST])).not.toEqual(before);
      // A file that holds the link's own text is no link either.
      const linked = await fingerprintFiles(repo.worktree, [TRACKED_TEST]);
      await rm(file);
      await writeFile(file, copy);
      expect(await fingerprintFiles(repo.worktree, [TRACKED_TEST])).not.toEqual(linked);
    });
  });

  it("takes no test source through a link", async () => {
    await withLinkRepo(async (repo) => {
      const linked = `${COMPONENT}/test/unit/link.test.ts`;
      await writeFile(repo.target, `it("${LINK_TARGET}/AC-2 b", () => {});\n`);
      await symlink(repo.target, join(repo.worktree, linked));
      expect(Object.keys(await storyTestSources(repo.context, repo.worktree))).toEqual([TRACKED_TEST]);
    });
  });

  it("links no dependency into a package folder that is a link", async () => {
    await withLinkRepo(async (repo) => {
      await put(repo.root, "packages/lib/node_modules/dep/index.js", "");
      await put(repo.root, "packages/kernel/node_modules/dep/index.js", "");
      await symlink(repo.outside, join(repo.worktree, "packages/lib"));
      await linkDependencies(repo.root, repo.worktree);
      expect(await readdir(repo.outside)).toEqual(["target.txt"]);
      expect(await readFile(repo.target, "utf8")).toBe(OUTSIDE_TEXT);
      expect((await lstat(join(repo.worktree, "packages/kernel/node_modules/dep"))).isSymbolicLink()).toBe(true);
    });
  });
});
