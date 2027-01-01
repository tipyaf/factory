import { chmod, mkdir, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { discardLeftovers, keepAndDiscard, takeBackCommit } from "../../../src/loop/discard.ts";
import { restoreOutOfScope, takeSnapshot } from "../../../src/loop/scope.ts";
import type { StoryContext } from "../../../src/loop/story-context.ts";
import { asideFolder, keptFolder, type CopyTime } from "../../../src/story/steps.ts";
import { latin1File } from "../../support/hiding-filter.ts";
import { LINK_TARGET, put, textOf, withLinkRepo, type LinkRepo } from "../../support/link-repo.ts";
import { git } from "../../support/story-repo.ts";

const clock = (): string => "2026-01-01T00:00:00.000Z";
const RECORDS = ".factory/state/steps.jsonl";

const copies = async (repo: LinkRepo, time: CopyTime, target = LINK_TARGET): Promise<string[]> =>
  (await git(["for-each-ref", "--format=%(refname)", keptFolder(target, time)], repo.root)).split("\n").filter((ref) => ref !== "");

const inCopy = (repo: LinkRepo, ref: string | undefined, path: string): Promise<string> => git(["show", `${ref ?? "no copy"}:${path}`], repo.root);

async function committed(repo: LinkRepo, files: Readonly<Record<string, string>>, message = "more files"): Promise<void> {
  for (const [path, text] of Object.entries(files)) await put(repo.worktree, path, text);
  await git(["add", "-f", "--", ...Object.keys(files)], repo.worktree);
  await git(["commit", "-q", "-m", message], repo.worktree);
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
