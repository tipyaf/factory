import { chmod, link, lstat, mkdir, readdir, rename, rm, stat, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { discardLeftovers, keepAndDiscard, takeBackCommit } from "../../../src/loop/discard.ts";
import { restoreOutOfScope, takeSnapshot } from "../../../src/loop/scope.ts";
import type { StoryContext } from "../../../src/loop/story-context.ts";
import { commitAll } from "../../../src/loop/worktree.ts";
import { asideFolder, keptFolder, type CopyTime } from "../../../src/story/steps.ts";
import { latin1File } from "../../support/hiding-filter.ts";
import { LINK_TARGET, put, textOf, withLinkRepo, type LinkRepo } from "../../support/link-repo.ts";
import { git } from "../../support/story-repo.ts";

const clock = (): string => "2026-01-01T00:00:00.000Z";
const RECORDS = ".factory/state/steps.jsonl";

const copies = async (repo: LinkRepo, time: CopyTime, target = LINK_TARGET): Promise<string[]> =>
  (await git(["for-each-ref", "--format=%(refname)", keptFolder(target, time)], repo.root)).split("\n").filter((ref) => ref !== "");

const inCopy = (repo: LinkRepo, ref: string | undefined, path: string): Promise<string> => git(["-c", "core.precomposeunicode=false", "show", `${ref ?? "no copy"}:${path}`], repo.root);

async function committed(repo: LinkRepo, files: Readonly<Record<string, string>>, message = "more files"): Promise<void> {
  for (const [path, text] of Object.entries(files)) await put(repo.worktree, path, text);
  await git(["add", "-f", "--", ...Object.keys(files)], repo.worktree);
  await git(["commit", "-q", "-m", message], repo.worktree);
}

/** Commits files under the names given: on macOS git composes the letters of the names that it reads from the disk. */
async function committedAsSpelled(repo: LinkRepo, files: Readonly<Record<string, string>>): Promise<void> {
  for (const [path, text] of Object.entries(files)) await put(repo.worktree, path, text);
  await git(["-c", "core.precomposeunicode=false", "add", "--", ...Object.keys(files)], repo.worktree);
  await git(["commit", "-q", "-m", "names as they are"], repo.worktree);
}

/** Whether the disk of the repository keeps two names apart that differ by their case. */
async function mindsCase({ outside }: LinkRepo): Promise<boolean> {
  return (await textOf(join(outside, "TARGET.txt"))) === undefined;
}

/** The two ways a step throws files away: the discard of everything, and the restore of what a run changed outside `src`. */
const WAYS: readonly { readonly name: string; readonly time: CopyTime; readonly around: (repo: LinkRepo, change: () => Promise<void>) => Promise<unknown> }[] = [
  {
    name: "a discard",
    time: "start",
    around: async (repo, change) => {
      await change();
      await discardLeftovers(repo.context, clock);
    },
  },
  {
    name: "a restore after a run",
    time: "step",
    around: async (repo, change) => {
      const before = await takeSnapshot(repo.worktree);
      await change();
      return restoreOutOfScope(repo.context, clock, before, ["src/**"], "developer");
    },
  },
];

/** What the work says on stderr, and its error. */
async function said(work: () => Promise<unknown>): Promise<string> {
  const printed: string[] = [];
  const spy = vi.spyOn(process.stderr, "write").mockImplementation((text) => printed.push(String(text)) > 0);
  try {
    await work();
  } catch (error) {
    printed.push(String(error));
  } finally {
    spy.mockRestore();
  }
  return printed.join("");
}

describe("REQ-004/S-7 no file of a person is lost when a step throws the changes of the worktree away", () => {
  it.each(WAYS)("$name copies an ignored file that stands in place of a file or of a folder of HEAD", async ({ time, around }) => {
    await withLinkRepo(async (repo) => {
      const { worktree } = repo;
      await committed(repo, { ".gitignore": "*.env\n/gen\n", "gen/keep.ts": "tracked\n" });
      await around(repo, async () => {
        await rm(join(worktree, "docs/notes.md"));
        await put(worktree, "docs/notes.md/my.env", "in place of a file\n");
        await rm(join(worktree, "gen"), { recursive: true });
        await writeFile(join(worktree, "gen"), "in place of a folder\n");
      });
      const [kept] = await copies(repo, time);
      expect([await inCopy(repo, kept, "docs/notes.md/my.env"), await inCopy(repo, kept, "gen")]).toEqual(["in place of a file", "in place of a folder"]);
      expect([await textOf(join(worktree, "docs/notes.md")), await textOf(join(worktree, "gen/keep.ts"))]).toEqual(["notes\n", "tracked\n"]);
    });
  });

  it("a discard copies a staged ignored file whose name is not UTF-8", async (context) => {
    await withLinkRepo(async (repo) => {
      await writeFile(join(repo.root, ".git/info/exclude"), "*.txt\n");
      const name = await latin1File(repo.worktree, "mine\n");
      // APFS refuses the name; the Linux job of CI runs this.
      if (name === undefined) return context.skip();
      await git(["add", "-f", "-A"], repo.worktree);
      await discardLeftovers(repo.context, clock);
      const [kept = ""] = await copies(repo, "start");
      await put(repo.outside, "same", "mine\n");
      expect(await git(["ls-tree", kept], repo.root)).toContain(`${await git(["hash-object", join(repo.outside, "same")], repo.root)}\t"caf\\351.txt"`);
      expect(await git(["status", "--porcelain", "--ignored"], repo.worktree)).toBe("");
    });
  });

  it("a discard moves the files git cannot copy to `.fx/discarded`, says where, and the next step finds a clean worktree", async () => {
    await withLinkRepo(async (repo) => {
      const { root, worktree } = repo;
      await committed(repo, { ".gitattributes": "*.u16 text working-tree-encoding=UTF-16\n" });
      await put(worktree, "docs/notes.md", "changed\n");
      await put(worktree, "secret.txt", "secret\n");
      await put(worktree, "no-mark.u16", "no byte order mark");
      await put(worktree, "mine.txt", "mine\n");
      for (const path of ["docs/notes.md", "secret.txt"]) await chmod(join(worktree, path), 0o000);
      const output = await said(() => discardLeftovers(repo.context, clock));
      const [kept = ""] = await copies(repo, "start");
      const aside = join(root, asideFolder(kept));
      expect(output).toContain(`moved to ${aside}`);
      for (const path of ["docs/notes.md", "secret.txt"]) await chmod(join(aside, path), 0o600);
      const moved = ["docs/notes.md", "secret.txt", "no-mark.u16"];
      expect(await Promise.all(moved.map((path) => textOf(join(aside, path))))).toEqual(["changed\n", "secret\n", "no byte order mark"]);
      for (const path of moved) expect(output).toContain(path);
      expect(await inCopy(repo, kept, "mine.txt")).toBe("mine");
      expect(await git(["log", "-1", "--format=%B", kept], root)).toMatch(/Not in this copy.*docs\/notes\.md/s);
      expect(JSON.parse((await textOf(join(root, RECORDS))) ?? "")).toMatchObject({ kept, paths: ["docs/notes.md", "mine.txt", "no-mark.u16", "secret.txt"] });
      expect(await textOf(join(worktree, "docs/notes.md"))).toBe("notes\n");
      expect(await git(["status", "--porcelain"], worktree)).toBe("");
      expect(await keepAndDiscard(repo.context, clock(), "start")).toBeUndefined();
    });
  });

  it("a restore after a run puts the paths back beside a file git cannot copy, which stays when the run may write it and is moved when not", async () => {
    await withLinkRepo(async (repo) => {
      const { root, worktree } = repo;
      const before = await takeSnapshot(worktree);
      await put(worktree, "docs/notes.md", "changed\n");
      for (const path of ["src/fixture.txt", "docs/secret.txt"]) {
        await put(worktree, path, "x\n");
        await chmod(join(worktree, path), 0o000);
      }
      expect(await restoreOutOfScope(repo.context, clock, before, ["src/**"], "developer")).toEqual(["docs/notes.md", "docs/secret.txt"]);
      expect(await textOf(join(worktree, "docs/notes.md"))).toBe("notes\n");
      expect((await stat(join(worktree, "src/fixture.txt"))).mode & 0o777).toBe(0);
      const [kept = ""] = await copies(repo, "step");
      expect(await readdir(join(worktree, "docs"))).not.toContain("secret.txt");
      expect(await readdir(join(root, asideFolder(kept), "docs"))).toEqual(["secret.txt"]);
    });
  });

  it("a restore after a run keeps in its copy what a person wrote at, below or in place of the folder of an ignore file that was not committed", async () => {
    for (const path of ["docs/new/.gitignore", "docs/new", "docs/new/.gitignore/mine.txt"]) {
      await withLinkRepo(async (repo) => {
        const { worktree } = repo;
        await put(worktree, "docs/new/.gitignore", "*.log\n");
        const before = await takeSnapshot(worktree);
        await rm(join(worktree, "docs/new"), { recursive: true });
        await put(worktree, path, "of a person\n");
        await put(worktree, "note.md", "x\n");
        await restoreOutOfScope(repo.context, clock, before, ["src/**"], "verifier");
        expect(await textOf(join(worktree, "docs/new/.gitignore"))).toBe("*.log\n");
        const [kept] = await copies(repo, "step");
        expect([await inCopy(repo, kept, path), await inCopy(repo, kept, "note.md")]).toEqual(["of a person", "x"]);
      });
    }
  });

  it("a discard that stops between two files git cannot copy says where the first one went", async () => {
    await withLinkRepo(async (repo) => {
      const { root, worktree } = repo;
      for (const path of ["a.txt", "z/z.txt"]) {
        await put(worktree, path, "mine\n");
        await chmod(join(worktree, path), 0o000);
      }
      await chmod(join(worktree, "z"), 0o555);
      const output = await said(() => discardLeftovers(repo.context, clock));
      await chmod(join(worktree, "z"), 0o755);
      const [kept = ""] = await copies(repo, "start");
      expect(output).toContain(`git cannot copy a.txt; moved to ${join(root, asideFolder(kept))}`);
      expect(output).toMatch(/WORKTREE_NOT_COPIED: z\/z\.txt/);
      expect(await readdir(join(root, asideFolder(kept)))).toContain("a.txt");
      expect(await readdir(join(worktree, "z"))).toEqual(["z.txt"]);
    });
  });

  it.each(WAYS)("$name works in a sparse worktree, and its copy deletes none of the files that are left out of it", async ({ time, around }) => {
    await withLinkRepo(async (repo) => {
      const { worktree } = repo;
      await git(["sparse-checkout", "set", "src"], worktree);
      expect(await textOf(join(worktree, "docs/notes.md"))).toBeUndefined();
      await around(repo, async () => {
        await put(worktree, "mine.txt", "mine\n");
        await put(worktree, "docs/mine.txt", "out of the cone\n");
      });
      const [kept] = await copies(repo, time);
      expect([await inCopy(repo, kept, "mine.txt"), await inCopy(repo, kept, "docs/mine.txt"), await inCopy(repo, kept, "docs/notes.md")]).toEqual(["mine", "out of the cone", "notes"]);
      expect(await git(["status", "--porcelain"], worktree)).toBe("");
    });
  });

  it.each([
    { name: "a sparse worktree", leave: (worktree: string) => git(["sparse-checkout", "set", "src"], worktree) },
    { name: "a mark of a person", leave: (worktree: string) => git(["update-index", "--skip-worktree", "docs/notes.md"], worktree) },
  ])("a discard stops and names its copy when git leaves a file in place of one that $name leaves out", async ({ leave }) => {
    await withLinkRepo(async (repo) => {
      const { worktree } = repo;
      await leave(worktree);
      await rm(join(worktree, "docs/notes.md"), { force: true });
      await put(worktree, "docs/notes.md/mine.txt", "mine\n");
      await put(worktree, "precious.txt", "once\n");
      const output = await said(() => discardLeftovers(repo.context, clock));
      const [kept = ""] = await copies(repo, "start");
      expect(output).toMatch(/WORKTREE_NOT_CLEAN: .*docs\/notes\.md\/mine\.txt/);
      expect(output).toContain(`git show --stat ${kept}`);
      expect([await inCopy(repo, kept, "precious.txt"), await textOf(join(worktree, "docs/notes.md/mine.txt"))]).toEqual(["once", "mine\n"]);
      expect(await textOf(join(repo.root, RECORDS))).toBeUndefined();
    });
  });

  it("a discard keeps a tracked file whose name has a decomposed letter, and has nothing to throw away when it is the only one git shows", async () => {
    await withLinkRepo(async (repo) => {
      const { worktree } = repo;
      const name = "docs/e\u0301te\u0301.txt";
      await put(worktree, name, "summer\n");
      // On macOS `git init` turns on a setting with which git takes this name for another one, and its clean deletes the file.
      await git(["-c", "core.precomposeunicode=false", "add", "-A"], worktree);
      await git(["commit", "-q", "-m", "a decomposed name"], worktree);
      await put(worktree, "mine.txt", "mine\n");
      expect((await keepAndDiscard(repo.context, clock(), "start"))?.paths).toEqual(["mine.txt"]);
      expect(await textOf(join(worktree, name))).toBe("summer\n");
      expect(await keepAndDiscard(repo.context, clock(), "start")).toBeUndefined();
    });
  });

  it("a discard keeps the tracked files of a folder whose letters are spelled in two ways, and removes only what is new there", async () => {
    await withLinkRepo(async (repo) => {
      const { worktree } = repo;
      const folder = "te\u0301sts [a] *";
      await put(worktree, `${folder}/old.txt`, "old\n");
      await git(["-c", "core.precomposeunicode=false", "add", "-A"], worktree);
      await git(["commit", "-q", "-m", "a decomposed folder"], worktree);
      // The commit of a step: on macOS git composes the name of the folder for the new file.
      await put(worktree, `${folder}/new.txt`, "new\n");
      await git(["add", "-A"], worktree);
      await git(["commit", "-q", "-m", "a step"], worktree);
      // A step that puts a file back writes it under the other spelling.
      await rm(join(worktree, folder, "old.txt"));
      await put(worktree, `${folder}/old.txt`, "changed\n");
      await put(worktree, `${folder}/mine.txt`, "mine\n");
      await put(worktree, `${folder}x/mine.txt`, "mine\n");
      const discarded = await keepAndDiscard(repo.context, clock(), "start");
      expect(await readdir(join(worktree, folder))).toEqual(["new.txt", "old.txt"]);
      expect(await readdir(worktree)).not.toContain(`${folder}x`);
      expect([await textOf(join(worktree, folder, "old.txt")), await textOf(join(worktree, folder, "new.txt"))]).toEqual(["old\n", "new\n"]);
      const held = await git(["ls-tree", "-r", "--name-only", "-z", discarded?.kept ?? ""], repo.root);
      expect(held.split("\0").filter((path) => path.endsWith("mine.txt"))).toHaveLength(2);
      expect(await git(["ls-files", "--deleted"], worktree)).toBe("");
    });
  });

  it("a discard leaves every tracked file, whatever the case and the form of its name on the disk, and its copy holds only what changed", async () => {
    await withLinkRepo(async (repo) => {
      const { worktree } = repo;
      const staged = "drafts/e\u0301bauche.txt";
      await put(worktree, ".gitignore", "drafts/\n");
      // Where the disk takes them for one, both folders are one.
      const files = { "Re\u0301p/a.md": "a\n", "re\u0301p/c.md": "c\n", "re\u0301sume\u0301.md": "summary\n" };
      for (const [path, text] of Object.entries(files)) {
        await put(worktree, path, text);
        const blob = await git(["hash-object", "-w", "--", path], worktree);
        await git(["-c", "core.precomposeunicode=false", "update-index", "--add", "--cacheinfo", `100644,${blob.trim()},${path}`], worktree);
      }
      await git(["add", ".gitignore"], worktree);
      await git(["commit", "-q", "-m", "decomposed names"], worktree);
      const clean = async (): Promise<void> => {
        for (const [path, text] of Object.entries(files)) expect(await textOf(join(worktree, path))).toBe(text);
        expect(await git(["status", "--porcelain", "-uno"], worktree)).toBe("");
        expect(await keepAndDiscard(repo.context, clock(), "start")).toBeUndefined();
      };
      const changes = async (kept: string | undefined): Promise<string[]> => (await git(["diff-tree", "-r", "--name-only", "--no-renames", "-z", `${kept ?? "no copy"}^`, kept ?? ""], repo.root)).split("\0").filter((path) => path !== "");

      await put(worktree, "mine.txt", "mine\n");
      const added = await keepAndDiscard(repo.context, clock(), "start");
      expect([added?.paths, await changes(added?.kept)]).toEqual([["mine.txt"], ["mine.txt"]]);
      await clean();

      // The same file under another case; on Linux a removed file and a new one.
      await rename(join(worktree, "re\u0301sume\u0301.md"), join(worktree, "Re\u0301sume\u0301.md"));
      await put(worktree, "re\u0301p/c.md", "changed\n");
      const changed = await keepAndDiscard(repo.context, clock(), "start");
      // By its object: on macOS git composes the letters of its arguments too.
      const entry = (await git(["ls-tree", "-r", "-z", changed?.kept ?? ""], repo.root)).split("\0").find((line) => line.endsWith("\tre\u0301p/c.md"));
      expect(await git(["cat-file", "blob", entry?.split(/\s/)[2] ?? "no entry"], repo.root)).toBe("changed");
      await clean();

      // An ignored file that is staged: the reset removes it.
      await put(worktree, staged, "draft\n");
      await git(["-c", "core.precomposeunicode=false", "add", "-f", "--", staged], worktree);
      const held = await changes((await keepAndDiscard(repo.context, clock(), "start"))?.kept);
      expect(held.map((path) => path.normalize("NFD"))).toEqual([staged]);
      expect(await textOf(join(worktree, staged))).toBeUndefined();
      await clean();
    });
  });

  it("a discard finds nothing to throw away when two tracked names fold into one and the disk keeps them apart", async () => {
    await withLinkRepo(async (repo) => {
      // A dotless and a dotted i: two files on every disk. The case of the last two: two files where the disk minds the case.
      const files = { "Re\u0301/kap\u0131.md": "dotless\n", "Re\u0301/kapi.md": "dotted\n", "Re\u0301.md": "upper\n", "re\u0301.md": "lower\n" };
      const apart = await mindsCase(repo);
      await committedAsSpelled(repo, Object.fromEntries(Object.entries(files).filter(([path]) => apart || path.includes("/"))));
      expect(await keepAndDiscard(repo.context, clock(), "start")).toBeUndefined();
      await put(repo.worktree, "mine.txt", "mine\n");
      expect((await keepAndDiscard(repo.context, clock(), "start"))?.paths).toEqual(["mine.txt"]);
      expect(await textOf(join(repo.worktree, "Re\u0301/kap\u0131.md"))).toBe("dotless\n");
    });
  });

  it("a discard leaves a file that a person marked `skip-worktree`, whatever the form of its name", async () => {
    await withLinkRepo(async (repo) => {
      const { worktree } = repo;
      const [same, changed] = [["docs/plain.md", "docs/re\u0301sume\u0301.md"], ["docs/changed.md", "docs/change\u0301.md"]];
      const marked = [...same, ...changed];
      await committedAsSpelled(repo, Object.fromEntries(marked.map((path) => [path, "of HEAD\n"])));
      await git(["-c", "core.precomposeunicode=false", "update-index", "--skip-worktree", ...marked], worktree);
      for (const path of changed) await put(worktree, path, "of a person\n");
      await put(worktree, "mine.txt", "mine\n");
      const discarded = await keepAndDiscard(repo.context, clock(), "start");
      expect(discarded?.paths).toEqual(["mine.txt"]);
      expect(await Promise.all(marked.map((path) => textOf(join(worktree, path))))).toEqual(["of HEAD\n", "of HEAD\n", "of a person\n", "of a person\n"]);
      for (const path of changed) expect(await inCopy(repo, discarded?.kept, path)).toBe("of a person");
    });
  });

  it("a discard leaves, beside a file with a decomposed name, the empty folder of a submodule and what an ignore file left out of a sparse worktree hides", async () => {
    await withLinkRepo(async (repo) => {
      const { worktree } = repo;
      const module = "modules/re\u0301/sub\u0301";
      await committedAsSpelled(repo, { "src/e\u0301.md": "tracked\n", "docs/.gitignore": "*.log\n" });
      await git(["-c", "core.precomposeunicode=false", "update-index", "--add", "--cacheinfo", `160000,${(await git(["rev-parse", "HEAD"], worktree)).trim()},${module}`], worktree);
      await git(["commit", "-q", "-m", "a submodule"], worktree);
      await mkdir(join(worktree, module), { recursive: true });
      await git(["sparse-checkout", "set", "src", "modules"], worktree);
      await put(worktree, "docs/mine.log", "mine\n");
      await put(worktree, "mine.txt", "mine\n");
      expect((await keepAndDiscard(repo.context, clock(), "start"))?.paths).toContain("mine.txt");
      expect(await readdir(join(worktree, module))).toEqual([]);
      expect(await textOf(join(worktree, "docs/mine.log"))).toBe("mine\n");
      expect(await keepAndDiscard(repo.context, clock(), "start")).toBeUndefined();
    });
  });

  it("a discard names a removed file with a decomposed name once, as removed, in its record and in its copy", async () => {
    await withLinkRepo(async (repo) => {
      const { worktree } = repo;
      const [gone, unstaged, below] = ["docs/gone\u0301.md", "docs/unstaged\u0301.md", "docs/fe\u0301/k.md"] as const;
      await committedAsSpelled(repo, { [gone]: "gone\n", [unstaged]: "unstaged\n", [below]: "below\n" });
      await rm(join(worktree, gone));
      await git(["-c", "core.precomposeunicode=false", "rm", "-q", "--cached", "--", unstaged], worktree);
      await rm(join(worktree, "docs/fe\u0301"), { recursive: true });
      await put(worktree, "docs/fe\u0301", "in place of a folder\n");
      const discarded = await keepAndDiscard(repo.context, clock(), "start");
      expect(discarded?.paths.map((path) => path.normalize("NFD")).sort()).toEqual(["docs/fe\u0301", below, gone, unstaged]);
      const changes = (await git(["diff-tree", "-r", "--name-status", "--no-renames", "-z", `${discarded?.kept ?? "no copy"}^`, discarded?.kept ?? ""], repo.root)).split("\0").map((entry) => entry.normalize("NFD"));
      expect(changes).toEqual(expect.arrayContaining(["A", "docs/fe\u0301", "D", below, gone]));
      expect(changes.filter((entry) => entry.includes("/"))).toHaveLength(3);
      for (const [path, text] of [[gone, "gone\n"], [unstaged, "unstaged\n"], [below, "below\n"]] as const) expect(await textOf(join(worktree, path))).toBe(text);
      expect(await keepAndDiscard(repo.context, clock(), "start")).toBeUndefined();
    });
  });

  it("a discard that cannot remove a new file leaves the tracked files with a decomposed name", async () => {
    await withLinkRepo(async (repo) => {
      const { worktree } = repo;
      await committedAsSpelled(repo, { "docs/e\u0301.md": "tracked\n" });
      await put(worktree, "z/mine.txt", "mine\n");
      await chmod(join(worktree, "z"), 0o555);
      const output = await said(() => keepAndDiscard(repo.context, clock(), "start"));
      await chmod(join(worktree, "z"), 0o755);
      const [kept = "no copy"] = await copies(repo, "start");
      expect(output).toContain(`git show --stat ${kept}`);
      expect(await textOf(join(worktree, "docs/e\u0301.md"))).toBe("tracked\n");
    });
  });

  it("a commit taken back leaves each tracked file with a decomposed name, and the next commit does not remove it", async () => {
    await withLinkRepo(async (repo) => {
      const { context, worktree } = repo;
      const names = ["docs/e\u0301.md", "fe\u0301/one.md", "fe\u0301/two.md"];
      await committedAsSpelled(repo, Object.fromEntries(names.map((path) => [path, `${path}\n`])));
      // On macOS `git add -A` adds the composed name beside the decomposed one of HEAD: one file, two names of the index.
      await put(worktree, "src/a.ts", "first\n");
      await commitAll(worktree, "the first try");
      await said(() => takeBackCommit(context, clock, ["src/a.ts"], "a reason"));
      for (const path of names) expect(await textOf(join(worktree, path))).toBe(`${path}\n`);
      await put(worktree, "src/a.ts", "second\n");
      await commitAll(worktree, "the second try");
      expect(await git(["diff-tree", "-r", "--name-only", "--no-renames", "--diff-filter=D", "HEAD~1", "HEAD"], worktree)).toBe("");
    });
  });

  it.each(["shows", "ignores"])("a discard puts a folder back that was renamed, with a link left in its place that git %s", async (way) => {
    await withLinkRepo(async (repo) => {
      const { root, worktree } = repo;
      if (way === "ignores") await writeFile(join(root, ".git/info/exclude"), "ee\n");
      await committed(repo, { "ee/a.md": "of HEAD\n", "ee/sub/b.md": "of HEAD\n" });
      await rename(join(worktree, "ee"), join(worktree, "moved"));
      await symlink("moved", join(worktree, "ee"));
      const discarded = await keepAndDiscard(repo.context, clock(), "start");
      expect(discarded?.paths).toEqual(expect.arrayContaining(["ee", "ee/a.md", "moved/a.md"]));
      expect(await inCopy(repo, discarded?.kept, "ee")).toBe("moved");
      for (const path of ["ee/a.md", "ee/sub/b.md"]) expect(await textOf(join(worktree, path))).toBe("of HEAD\n");
      expect(await git(["status", "--porcelain"], worktree)).toBe("");
    });
  });

  it("a discard that cannot remove a new file writes the tracked files back that its reset deleted", async () => {
    await withLinkRepo(async (repo) => {
      const { worktree } = repo;
      await committedAsSpelled(repo, { "docs/e\u0301.md": "tracked\n" });
      await put(worktree, "src/a.ts", "changed\n");
      await git(["add", "-A"], worktree);
      await put(worktree, "z/mine.txt", "mine\n");
      await chmod(join(worktree, "z"), 0o555);
      const output = await said(() => keepAndDiscard(repo.context, clock(), "start"));
      await chmod(join(worktree, "z"), 0o755);
      expect(output).toContain("z/mine.txt");
      expect(await textOf(join(worktree, "docs/e\u0301.md"))).toBe("tracked\n");
    });
  });

  it.each(["", "a mark hides it", "the clean fails"])("a discard refuses when a tracked file that nobody changed is missing at its end, and writes the others back %s", async (also) => {
    await withLinkRepo(async (repo) => {
      const { root, worktree } = repo;
      await committed(repo, { "docs/lost.txt": "of HEAD\n", "docs/next.md": "of HEAD\n" });
      // The filter deletes two files while git writes another one, then does not give the text of the first.
      await writeFile(join(root, ".git/info/attributes"), "*.txt filter=broken\n");
      await git(["config", "filter.broken.clean", "cat"], root);
      await git(["config", "filter.broken.smudge", `case %f in *lost*) exit 1;; esac; rm -f '${join(worktree, "docs/lost.txt")}' '${join(worktree, "docs/next.md")}'; cat`], root);
      await git(["config", "filter.broken.required", "true"], root);
      await put(worktree, "docs/other.txt", "of HEAD\n");
      await git(["add", "docs/other.txt"], worktree);
      await git(["commit", "-q", "-m", "another file"], worktree);
      await put(worktree, "docs/other.txt", "changed\n");
      if (also === "a mark hides it") await git(["update-index", "--assume-unchanged", "docs/lost.txt"], worktree);
      await put(worktree, "z/mine.txt", "mine\n");
      if (also === "the clean fails") await chmod(join(worktree, "z"), 0o555);
      const output = await said(() => keepAndDiscard(repo.context, clock(), "start"));
      await chmod(join(worktree, "z"), 0o755).catch(() => undefined);
      expect(await textOf(join(worktree, "docs/lost.txt"))).toBeUndefined();
      expect(await textOf(join(worktree, "docs/next.md"))).toBe("of HEAD\n");
      expect(output).toMatch(/WORKTREE_NOT_CLEAN: .* run the command again: docs\/lost\.txt; git says: /);
      if (also === "the clean fails") expect(output).toContain("z/mine.txt");
    });
  });

  /** Commits `files` and `docs/other.txt`, then changes this one: a reset that writes it runs `meanwhile`, in the worktree. For any other `.txt`, git runs `smudge`. */
  async function withFilter(repo: LinkRepo, files: readonly string[], meanwhile: string, smudge: string): Promise<void> {
    const { root, worktree } = repo;
    await committed(repo, Object.fromEntries([...files, "docs/other.txt"].map((path) => [path, "of HEAD\n"])));
    await writeFile(join(root, ".git/info/attributes"), "*.txt filter=broken\n");
    await git(["config", "filter.broken.clean", "cat"], root);
    await git(["config", "filter.broken.smudge", `cd '${worktree}'; case %f in *other*) ${meanwhile}; cat;; *) ${smudge};; esac`], root);
    await git(["config", "filter.broken.required", "true"], root);
    await put(worktree, "docs/other.txt", "changed\n");
  }

  it("a discard stops after ten files in a row that git cannot write, with a short error, and the next one writes them all", async () => {
    await withLinkRepo(async (repo) => {
      const { root, worktree, outside } = repo;
      const names = Array.from({ length: 30 }, (_, index) => `docs/lost-${String(index + 10)}.txt`);
      await withFilter(repo, names, "rm -f docs/lost-*.txt", `echo %f >> '${join(outside, "tried")}'; echo no text for %f >&2; exit 1`);
      const output = await said(() => keepAndDiscard(repo.context, clock(), "start"));
      expect((await textOf(join(outside, "tried")))?.trim().split("\n")).toHaveLength(10);
      expect(output).toContain(`run the command again: ${names.slice(0, 10).join(", ")}, and 20 more; git failed 10 times in a row with nothing written in between, so 20 more were not tried`);
      expect(output).toContain("no text for docs/lost-10.txt");
      expect(output).not.toContain("docs/lost-20.txt");
      await git(["config", "filter.broken.smudge", "cat"], root);
      await keepAndDiscard(repo.context, clock(), "start");
      for (const path of names) expect(await textOf(join(worktree, path))).toBe("of HEAD\n");
      expect(await git(["status", "--porcelain"], worktree)).toBe("");
    });
  });

  it("a discard tries every missing file while git writes some between those that stop it", async () => {
    await withLinkRepo(async (repo) => {
      const names = Array.from({ length: 24 }, (_, index) => `docs/lost-${String(index + 10)}.${index % 2 === 0 ? "txt" : "md"}`);
      await withFilter(repo, names, "rm -f docs/lost-*", "exit 1");
      const output = await said(() => keepAndDiscard(repo.context, clock(), "start"));
      expect(output).toContain(", docs/lost-28.txt, and 2 more; git says: ");
      for (const path of names.filter((name) => name.endsWith(".md"))) expect(await textOf(join(repo.worktree, path))).toBe("of HEAD\n");
    });
  });

  it("a discard leaves only the file that git cannot write when the settings of git ask for more than one worker", async () => {
    await withLinkRepo(async (repo) => {
      await withFilter(repo, ["docs/a.md", "docs/b.md", "docs/lost.txt"], "rm -f docs/a.md docs/b.md docs/lost.txt", "exit 1");
      await git(["config", "checkout.workers", "2"], repo.root);
      expect(await said(() => keepAndDiscard(repo.context, clock(), "start"))).toContain("run the command again: docs/lost.txt; git says: ");
      for (const path of ["docs/a.md", "docs/b.md"]) expect(await textOf(join(repo.worktree, path))).toBe("of HEAD\n");
    });
  });

  it.each([
    { run: "wrote each of its files", lock: "", last: "docs/d.txt" },
    { run: "wrote files and failed for another one", lock: "; chmod 555 docs/c", last: "docs/c/lost.md, and 1 more" },
  ])("a discard counts the stops again after a run of git that $run", async ({ lock, last }) => {
    await withLinkRepo(async (repo) => {
      const { worktree } = repo;
      // Nine stops, then 200 names in one run: git writes them, or goes on after the one in the locked folder. Then the tenth stop.
      const broken = Array.from({ length: 9 }, (_, index) => `docs/a-${String(index)}.txt`);
      const plain = Array.from({ length: 199 }, (_, index) => `docs/b-${String(index + 100)}.md`);
      const files = [...broken, ...plain, "docs/c/lost.md", "docs/c/stays.md", "docs/d.txt", "docs/e.md"];
      await withFilter(repo, files, `rm -f docs/a-*.txt docs/b-*.md docs/c/lost.md docs/d.txt docs/e.md${lock}`, "exit 1");
      const output = await said(() => keepAndDiscard(repo.context, clock(), "start"));
      await chmod(join(worktree, "docs/c"), 0o755);
      expect(output).toContain(`run the command again: ${broken.join(", ")}, ${last}; git says: `);
      expect(await textOf(join(worktree, "docs/e.md"))).toBe("of HEAD\n");
    });
  });

  it("a discard tries every missing file when git goes on after each one that it cannot write", async () => {
    await withLinkRepo(async (repo) => {
      const { worktree } = repo;
      const names = Array.from({ length: 12 }, (_, index) => `locked/lost-${String(index + 10)}.md`);
      await withFilter(repo, [...names, "locked/stays.md", "next.md"], "rm -f locked/lost-*.md next.md; chmod 555 locked", "cat");
      const output = await said(() => keepAndDiscard(repo.context, clock(), "start"));
      await chmod(join(worktree, "locked"), 0o755);
      expect(output).toContain(`run the command again: ${names.slice(0, 10).join(", ")}, and 2 more; git says: `);
      expect(await textOf(join(worktree, "next.md"))).toBe("of HEAD\n");
    });
  });

  it("a discard that git stops leaves what a person writes in a file just put back, and puts back one that a link only seems to hold", async () => {
    await withLinkRepo(async (repo) => {
      const { root, worktree, outside } = repo;
      // Git writes docs/a.md, then stops at docs/lost-too.txt: meanwhile a person writes in the first one, once.
      await withFilter(repo, ["docs/a.md", "docs/lost.txt", "docs/lost-too.txt", "linked/a.md"], "rm -f docs/a.md docs/lost*.txt linked/a.md; rmdir linked; ln -s docs linked", `mkdir '${join(outside, "once")}' && echo of a person > docs/a.md; exit 1`);
      await writeFile(join(root, ".git/info/exclude"), "linked\n");
      const output = await said(() => keepAndDiscard(repo.context, clock(), "start"));
      expect(output).toContain("run the command again: docs/lost-too.txt, docs/lost.txt; git says: ");
      expect(await textOf(join(worktree, "docs/a.md"))).toBe("of a person\n");
      expect((await lstat(join(worktree, "linked"))).isDirectory()).toBe(true);
      expect(await textOf(join(worktree, "linked/a.md"))).toBe("of HEAD\n");
    });
  });

  it("a discard refuses when git fails although every file stands: one can be written in part", async () => {
    await withLinkRepo(async (repo) => {
      await withFilter(repo, ["docs/lost.txt"], "rm -f docs/lost.txt", "echo a part > docs/lost.txt; exit 1");
      expect(await said(() => keepAndDiscard(repo.context, clock(), "start"))).toMatch(/WORKTREE_NOT_CLEAN: .* run the command again: docs\/lost\.txt; git says: /);
    });
  });

  it("a discard removes a new file that stands in the empty folder of a submodule with a decomposed name", async () => {
    await withLinkRepo(async (repo) => {
      const { worktree } = repo;
      const module = "mode\u0301/sub";
      await git(["-c", "core.precomposeunicode=false", "update-index", "--add", "--cacheinfo", `160000,${(await git(["rev-parse", "HEAD"], worktree)).trim()},${module}`], worktree);
      await git(["commit", "-q", "-m", "a submodule"], worktree);
      await put(worktree, `${module}/stray.txt`, "mine\n");
      const discarded = await keepAndDiscard(repo.context, clock(), "start");
      // Under an ASCII name, and where git does not compose the letters, git shows nothing of this folder.
      if (discarded !== undefined) expect(await readdir(join(worktree, module))).toEqual([]);
      expect(await keepAndDiscard(repo.context, clock(), "start")).toBeUndefined();
    });
  });

  it("a discard has nothing to throw away when such a file with a second link has a neighbour whose name folds the same", async () => {
    await withLinkRepo(async (repo) => {
      const names = ["docs/kap\u0131e\u0301.md", "docs/kapie\u0301.md"] as const;
      await committedAsSpelled(repo, { [names[0]]: "dotless\n", [names[1]]: "dotted\n" });
      await link(join(repo.worktree, names[0]), join(repo.outside, "second"));
      expect(await keepAndDiscard(repo.context, clock(), "start")).toBeUndefined();
      await put(repo.worktree, "mine.txt", "mine\n");
      expect((await keepAndDiscard(repo.context, clock(), "start"))?.paths).toEqual(["mine.txt"]);
      expect((await stat(join(repo.worktree, names[0]))).nlink).toBe(2);
    });
  });

  it("a discard has nothing to throw away when an unchanged file with a decomposed name has a second link", async () => {
    await withLinkRepo(async (repo) => {
      const name = "docs/e\u0301.md";
      await committedAsSpelled(repo, { [name]: "tracked\n" });
      await link(join(repo.worktree, name), join(repo.outside, "second"));
      expect(await keepAndDiscard(repo.context, clock(), "start")).toBeUndefined();
      expect((await stat(join(repo.worktree, name))).nlink).toBe(2);
    });
  });

  it("a discard copies and removes the files of a renamed folder, also when a link has the old name and a mark hides the old files", async (context) => {
    await withLinkRepo(async (repo) => {
      // Where the disk does not mind the case, the link and the folder cannot stand side by side; the Linux job of CI runs this.
      const name = (await mindsCase(repo)) ? "Docs" : undefined;
      if (name === undefined) return context.skip();
      const { root, worktree } = repo;
      const old = (await git(["ls-files", "--", "docs"], worktree)).split("\n");
      await git(["update-index", "--skip-worktree", ...old], worktree);
      await rename(join(worktree, "docs"), join(worktree, name));
      await symlink(name, join(worktree, "docs"));
      await writeFile(join(root, ".git/info/exclude"), "docs\n");
      const discarded = await keepAndDiscard(repo.context, clock(), "start");
      expect(discarded?.paths).toContain("Docs/notes.md");
      expect(await inCopy(repo, discarded?.kept, "Docs/notes.md")).toBe("notes");
      expect(await textOf(join(worktree, "Docs/notes.md"))).toBeUndefined();
    });
  });

  it.each(WAYS)("$name names its copy when the record cannot be written", async ({ time, around }) => {
    await withLinkRepo(async (repo) => {
      // A folder has the name of the file; a full disk does the same.
      await mkdir(join(repo.root, RECORDS), { recursive: true });
      const output = await said(() => around(repo, () => put(repo.worktree, "mine.txt", "mine\n")));
      const [kept = ""] = await copies(repo, time);
      expect(output).toContain("Error");
      expect(output).toContain(`git show --stat ${kept}`);
      expect(await inCopy(repo, kept, "mine.txt")).toBe("mine");
    });
  });

  it("the sixth copy removes the oldest of its own folder, with the files moved for it, and nothing else", async () => {
    await withLinkRepo(async (repo) => {
      const other: StoryContext = { ...repo.context, target: "REQ-010/S-2" };
      const made = async (context: StoryContext, day: number, time: CopyTime): Promise<string> => {
        await put(repo.worktree, "mine.txt", `${String(day)}\n`);
        await put(repo.worktree, "secret.txt", "secret\n");
        await chmod(join(repo.worktree, "secret.txt"), 0o000);
        return String((await keepAndDiscard(context, `2026-01-0${String(day)}T00:00:00.000Z`, time))?.kept);
      };
      const step = await made(repo.context, 1, "step");
      const neighbour = await made(other, 1, "start");
      const mine: string[] = [];
      for (const day of [2, 3, 4, 5, 6, 7]) mine.push(await made(repo.context, day, "start"));
      expect(await copies(repo, "start")).toEqual(mine.slice(1));
      expect([await copies(repo, "step"), await copies(repo, "start", "REQ-010/S-2")]).toEqual([[step], [neighbour]]);
      const aside = async (ref: string): Promise<string[]> => readdir(join(repo.root, asideFolder(ref))).catch(() => []);
      expect(await Promise.all([...mine, step, neighbour].map(aside))).toEqual([[], ...Array.from({ length: 7 }, () => ["secret.txt"])]);
    });
  });

  it("a commit taken back stays on its branch when the copy cannot be made", async () => {
    await withLinkRepo(async (repo) => {
      const { root, worktree } = repo;
      await committed(repo, { "src/new.ts": "new\n" }, "the work");
      const tip = await git(["rev-parse", "HEAD"], worktree);
      // No ref can be made below a file.
      await writeFile(join(root, ".git/refs/fx"), "");
      await expect(takeBackCommit(repo.context, clock, ["src/new.ts"], "taken back")).rejects.toThrow("WORKTREE_NOT_COPIED");
      expect(await git(["rev-parse", "HEAD", repo.context.names.storyBranch], worktree)).toBe(`${tip}\n${tip}`);
      expect(await git(["status", "--porcelain"], worktree)).toBe("");
      expect([await textOf(join(worktree, "src/new.ts")), await textOf(join(root, RECORDS))]).toEqual(["new\n", undefined]);
    });
  });
});
