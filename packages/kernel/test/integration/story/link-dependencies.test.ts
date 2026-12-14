import { execFileSync } from "node:child_process";
import { lstat, mkdir, mkdtemp, readdir, readlink, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { linkDependencies } from "../../../src/loop/start.ts";

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

/** A main checkout with the AC-1 layout, and an empty worktree folder that has `packages/lib`. */
async function layout(): Promise<{ root: string; worktree: string }> {
  const base = await realpath(await mkdtemp(join(tmpdir(), "fx-link-deps-")));
  dirs.push(base);
  const root = join(base, "repo");
  const modules = join(root, "node_modules");
  await mkdir(root, { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main", root], { stdio: "ignore" });
  for (const folder of ["pkg", ".bin", ".pnpm", ".vite-temp", ".vitest", join("@scope", "ext")]) await mkdir(join(modules, folder), { recursive: true });
  await writeFile(join(modules, ".modules.yaml"), "layoutVersion: 5\n");
  await mkdir(join(root, "packages", "lib", "node_modules", "dep"), { recursive: true });
  await symlink(join("..", "..", "packages", "lib"), join(modules, "@scope", "lib"));
  const worktree = join(base, "repo.worktrees", "W");
  await mkdir(join(worktree, "packages", "lib"), { recursive: true });
  return { root, worktree };
}

/** Every entry under `dir`, without following links: its kind, its inode and its link target. */
async function snapshot(dir: string): Promise<string[]> {
  const entries: string[] = [];
  async function walk(folder: string): Promise<void> {
    for (const name of (await readdir(folder)).sort()) {
      const path = join(folder, name);
      const info = await lstat(path);
      const kind = info.isSymbolicLink() ? `link:${await readlink(path)}` : info.isDirectory() ? "dir" : "file";
      entries.push(`${relative(dir, path)} ${kind} ${String(info.ino)}`);
      if (info.isDirectory() && !info.isSymbolicLink()) await walk(path);
    }
  }
  await walk(dir);
  return entries;
}

async function isLinkTo(path: string, target: string): Promise<boolean> {
  return (await lstat(path)).isSymbolicLink() && (await readlink(path)) === target;
}

async function isFolder(path: string): Promise<boolean> {
  const info = await lstat(path);
  return info.isDirectory() && !info.isSymbolicLink();
}

async function exists(path: string): Promise<boolean> {
  return lstat(path).then(() => true, () => false);
}

describe("REQ-026/S-2 a worktree's dependency folder", () => {
  it("REQ-026/S-2/AC-1 links each package, skips the tools' folders, links workspace packages to the worktree, and a second run changes nothing", async () => {
    const { root, worktree } = await layout();
    const main = join(root, "node_modules");
    const own = join(worktree, "node_modules");

    await linkDependencies(root, worktree);

    expect(await isFolder(own)).toBe(true);
    for (const name of ["pkg", ".bin", ".pnpm", ".modules.yaml"]) expect(await isLinkTo(join(own, name), join(main, name)), name).toBe(true);
    expect(await exists(join(own, ".vite-temp"))).toBe(false);
    expect(await exists(join(own, ".vitest"))).toBe(false);
    expect(await isFolder(join(own, "@scope"))).toBe(true);
    expect(await isLinkTo(join(own, "@scope", "ext"), join(main, "@scope", "ext"))).toBe(true);
    expect((await lstat(join(own, "@scope", "lib"))).isSymbolicLink()).toBe(true);
    expect(await realpath(join(own, "@scope", "lib"))).toBe(join(worktree, "packages", "lib"));
    expect(await isFolder(join(worktree, "packages", "lib", "node_modules"))).toBe(true);
    expect(await isLinkTo(join(worktree, "packages", "lib", "node_modules", "dep"), join(root, "packages", "lib", "node_modules", "dep"))).toBe(true);

    const first = await snapshot(worktree);
    await linkDependencies(root, worktree);
    expect(await snapshot(worktree)).toEqual(first);
  });

  it("REQ-026/S-2/AC-1 replaces a worktree's link to the main checkout's node_modules by a folder and leaves the main checkout's untouched", async () => {
    const { root, worktree } = await layout();
    const main = join(root, "node_modules");
    const own = join(worktree, "node_modules");
    await symlink(main, own, "dir");
    const before = await snapshot(root);

    await linkDependencies(root, worktree);

    expect(await isFolder(own)).toBe(true);
    expect(await isLinkTo(join(own, "pkg"), join(main, "pkg"))).toBe(true);
    expect(await exists(join(own, ".vite-temp"))).toBe(false);
    expect(await snapshot(root)).toEqual(before);
  });
});
