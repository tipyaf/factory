import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { excludeDependencyFolders } from "../../../src/loop/start.ts";

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

function git(args: readonly string[], cwd: string): void {
  execFileSync("git", ["-c", "user.email=t@example.com", "-c", "user.name=t", ...args], { cwd, stdio: "ignore" });
}

describe("REQ-023/S-1 fix round: excludeDependencyFolders in a linked worktree", () => {
  it("REQ-023/S-1/FIX-1 writes the main repository's info/exclude when the root is a linked worktree", async () => {
    const base = await realpath(await mkdtemp(join(tmpdir(), "fx-exclude-")));
    dirs.push(base);
    const main = join(base, "main");
    const linked = join(base, "linked");
    git(["init", "-q", "-b", "main", main], base);
    await writeFile(join(main, "a.txt"), "a\n");
    git(["add", "."], main);
    git(["commit", "-q", "-m", "init"], main);
    git(["worktree", "add", "-q", linked, "-b", "side"], main);

    await excludeDependencyFolders(linked);

    const exclude = (await readFile(join(main, ".git", "info", "exclude"), "utf8")).split("\n");
    expect(exclude).toEqual(expect.arrayContaining(["node_modules", ".vitest", ".fx"]));
  });

  it("REQ-023/S-1/FIX-1 still writes info/exclude in the main checkout, where the git directory is relative", async () => {
    const base = await realpath(await mkdtemp(join(tmpdir(), "fx-exclude-")));
    dirs.push(base);
    git(["init", "-q", "-b", "main", base], base);

    await excludeDependencyFolders(base);

    const exclude = (await readFile(join(base, ".git", "info", "exclude"), "utf8")).split("\n");
    expect(exclude).toEqual(expect.arrayContaining(["node_modules", ".vitest", ".fx"]));
  });
});
