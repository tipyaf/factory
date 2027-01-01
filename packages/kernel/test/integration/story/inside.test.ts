import { execFileSync } from "node:child_process";
import { chmod, lstat, mkdir, mkdtemp, readdir, readFile, readlink, realpath, rename, rm, stat, symlink, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { entriesInside, entryInside, linkInside, moveInside, readTextInside, readTextsInside, removeInside, restoreInside, writeInside, type Entry } from "../../../src/loop/inside.ts";

const THEIRS = "theirs\n";
const file = (text: string, mode = 0o644): Entry => ({ kind: "file", bytes: Buffer.from(text), mode });

let parent: string;
let base: string;
let outside: string;

beforeEach(async () => {
  parent = await realpath(await mkdtemp(join(tmpdir(), "fx-inside-")));
  base = join(parent, "base");
  outside = join(parent, "outside");
  await mkdir(join(base, "dir/sub"), { recursive: true });
  await mkdir(outside);
  await writeFile(join(base, "dir/a.txt"), "a\n");
  await writeFile(join(base, "dir/sub/b.txt"), "b\n");
  await writeFile(join(outside, "a.txt"), THEIRS);
});

/** Every test ends here: nothing outside the base folder was written, created or removed. */
afterEach(async () => {
  try {
    expect(await readdir(outside)).toEqual(["a.txt"]);
    expect(await readFile(join(outside, "a.txt"), "utf8")).toBe(THEIRS);
  } finally {
    await rm(parent, { recursive: true, force: true });
  }
});

describe("the kernel's file access in a folder an agent wrote in (hotfix after checkpoint A2)", () => {
  it.each(["", "/etc/hosts", "../outside/a.txt", "dir/../../outside/a.txt", "dir//a.txt", "./dir/a.txt"])("refuses the path %j", async (path) => {
    await expect(entryInside(base, path)).rejects.toThrow("WORKTREE_PATH_UNSAFE");
    await expect(writeInside(base, path, "x")).rejects.toThrow("WORKTREE_PATH_UNSAFE");
    await expect(removeInside(base, path)).rejects.toThrow("WORKTREE_PATH_UNSAFE");
  });

  it("refuses a base folder that is a link, and one that does not exist for a write", async () => {
    await symlink(outside, join(parent, "linked"));
    await expect(readTextInside(join(parent, "linked"), "a.txt")).rejects.toThrow("WORKTREE_PATH_UNSAFE");
    await expect(writeInside(join(parent, "linked"), "a.txt", "x")).rejects.toThrow("WORKTREE_PATH_UNSAFE");
    await expect(writeInside(join(parent, "none"), "a.txt", "x")).rejects.toThrow("does not exist");
    expect(await entryInside(join(parent, "none"), "a.txt")).toEqual({ kind: "absent" });
  });

  it("reads a list in order, across shared, missing and linked folders", async () => {
    await symlink(outside, join(base, "linked"));
    await symlink(join(outside, "a.txt"), join(base, "dir/link.txt"));
    const paths = ["dir/a.txt", "dir/link.txt", "dir/none.txt", "dir/sub/b.txt", "linked/a.txt", "none/sub/c.txt", "dir/sub", "dir/a.txt"];
    expect((await entriesInside(base, paths)).map((entry) => entry.kind)).toEqual(["file", "link", "absent", "file", "absent", "absent", "folder", "file"]);
    expect([...(await readTextsInside(base, paths.slice(0, 6)))]).toEqual([["dir/a.txt", "a\n"], ["dir/link.txt", ""], ["dir/none.txt", ""], ["dir/sub/b.txt", "b\n"], ["linked/a.txt", ""], ["none/sub/c.txt", ""]]);
  });

  it("neither reads nor replaces a FIFO, and does not wait for it", async () => {
    execFileSync("mkfifo", [join(base, "dir/pipe")]);
    expect(await entryInside(base, "dir/pipe")).toEqual({ kind: "other" });
    expect(await readTextInside(base, "dir/pipe")).toBeUndefined();
    await expect(writeInside(base, "dir/pipe", "x")).rejects.toThrow("is not a regular file");
    await expect(restoreInside(base, "dir/pipe", { kind: "other" })).rejects.toThrow("cannot be put back");
    await restoreInside(base, "dir/pipe", file("back\n"));
    expect(await readFile(join(base, "dir/pipe"), "utf8")).toBe("back\n");
  });

  it("writes in place of a regular file alone, and makes the folders on the way", async () => {
    await symlink(outside, join(base, "linked"));
    await symlink(join(outside, "a.txt"), join(base, "dir/link.txt"));
    for (const path of ["linked/a.txt", "linked/new.txt", "dir/link.txt", "dir/sub", "dir/a.txt/c.txt"]) await expect(writeInside(base, path, "x"), path).rejects.toThrow("WORKTREE_PATH_UNSAFE");
    await writeInside(base, "dir/a.txt", "new\n");
    await writeInside(base, "one/two/three.txt", "deep\n");
    expect(await readFile(join(base, "dir/a.txt"), "utf8")).toBe("new\n");
    expect(await readFile(join(base, "one/two/three.txt"), "utf8")).toBe("deep\n");
    expect(await readlink(join(base, "dir/link.txt"))).toBe(join(outside, "a.txt"));
  });

  it("puts a file or a link back in place of a folder, and takes the links the folder holds, never their targets", async () => {
    await symlink(outside, join(base, "dir/sub/out"));
    await restoreInside(base, "dir/sub", file("back\n", 0o755));
    expect(await readFile(join(base, "dir/sub"), "utf8")).toBe("back\n");
    expect((await stat(join(base, "dir/sub"))).mode & 0o777).toBe(0o755);
    await restoreInside(base, "dir", { kind: "link", target: "../outside" });
    expect(await readlink(join(base, "dir"))).toBe("../outside");
    // A link on the way is replaced by a folder of the base.
    await restoreInside(base, "dir/a.txt", file("a\n"));
    expect((await lstat(join(base, "dir"))).isDirectory()).toBe(true);
    expect(await readFile(join(base, "dir/a.txt"), "utf8")).toBe("a\n");
  });

  it("makes a link only where nothing stands", async () => {
    await linkInside(base, "links/one", outside);
    expect(await readlink(join(base, "links/one"))).toBe(outside);
    await expect(linkInside(base, "dir/a.txt", outside)).rejects.toThrow("WORKTREE_PATH_UNSAFE");
    await expect(linkInside(base, "links/one/two", base)).rejects.toThrow("WORKTREE_PATH_UNSAFE");
  });

  it("moves a file to another base without reading it, and neither over what stands there nor through a link", async () => {
    const other = join(parent, "other");
    await mkdir(other);
    await chmod(join(base, "dir/a.txt"), 0o000);
    expect(await moveInside(base, "dir/a.txt", other, "kept/dir/a.txt")).toBe(true);
    expect((await stat(join(other, "kept/dir/a.txt"))).mode & 0o777).toBe(0);
    expect(await moveInside(base, "dir/a.txt", other, "kept/dir/a.txt")).toBe(false);
    await writeFile(join(other, "kept/b.txt"), THEIRS);
    await symlink(outside, join(other, "linked"));
    await symlink(outside, join(base, "linked"));
    for (const to of ["kept/b.txt", "linked/b.txt", "../outside/b.txt"]) await expect(moveInside(base, "dir/sub/b.txt", other, to), to).rejects.toThrow("WORKTREE_PATH_UNSAFE");
    expect(await moveInside(base, "linked/a.txt", other, "kept/theirs.txt").catch(() => false)).toBe(false);
    expect([await readFile(join(other, "kept/b.txt"), "utf8"), await readFile(join(base, "dir/sub/b.txt"), "utf8")]).toEqual([THEIRS, "b\n"]);
  });

  it("says what stopped it when a right is refused, and leaves the file", async () => {
    await chmod(join(base, "dir"), 0o555);
    try {
      if (process.getuid?.() !== 0) await expect(removeInside(base, "dir/a.txt")).rejects.toThrow(/WORKTREE_PATH_UNSAFE: .*dir\/a\.txt .*\(EACCES\)/);
    } finally {
      await chmod(join(base, "dir"), 0o755);
    }
    expect(await readFile(join(base, "dir/a.txt"), "utf8")).toBe("a\n");
  });

  it("stays inside while a folder on the way changes places with a link", async () => {
    const [dir, away] = [join(base, "dir"), join(base, "away")];
    const race = { over: false, turns: 0 };
    // The last two steps start again from one folder, whatever the kernel's writes made in the meantime.
    const steps = [
      () => rename(dir, away),
      () => symlink(outside, dir),
      () => unlink(dir),
      () => rename(away, dir),
      () => rm(away, { recursive: true, force: true }),
      () => mkdir(dir, { recursive: true }),
    ];
    const swap = (async () => {
      for (; !race.over; race.turns += 1) for (const step of steps) await step().catch(() => undefined);
    })();
    const seen = new Set<string | undefined>();
    for (let turn = 0; turn < 300; turn += 1) {
      await restoreInside(base, "dir/new.txt", file("new\n")).catch(() => undefined);
      await writeInside(base, "dir/other.txt", "other\n").catch(() => undefined);
      seen.add(await readTextInside(base, "dir/a.txt").catch(() => undefined));
      await removeInside(base, "dir/a.txt").catch(() => undefined);
    }
    race.over = true;
    await swap;
    expect(race.turns).toBeGreaterThan(20);
    expect(seen.has(THEIRS)).toBe(false);
  });
});
