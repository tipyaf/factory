import { spawnSync } from "node:child_process";
import { chmod, mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { repoRoot, run } from "../../support/temp-workspace.ts";

let dir = "";

afterEach(async () => {
  if (dir === "") return;
  await chmod(join(dir, ".git"), 0o755).catch(() => undefined);
  await rm(dir, { recursive: true, force: true });
  dir = "";
});

describe("REQ-026/S-6 the install script goes on when .git is protected", () => {
  it("REQ-026/S-6/AC-8 the prepare script exits 0 and sets no hooks path when .git cannot be written", async () => {
    const manifest = JSON.parse(await readFile(join(repoRoot, "package.json"), "utf8")) as { readonly scripts: Readonly<Record<string, string>> };
    const prepare = manifest.scripts["prepare"] ?? "";
    dir = await realpath(await mkdtemp(join(tmpdir(), "fx-prepare-")));
    const init = await run("git", ["init", "-q"], dir);
    expect(init.code, init.stderr).toBe(0);
    await chmod(join(dir, ".git"), 0o555);
    // Not through `run`: a shell there makes every caller's path part of a shell command (code scanning).
    const result = spawnSync("sh", ["-c", prepare], { cwd: dir, encoding: "utf8" });
    expect(result.status, result.stdout + result.stderr).toBe(0);
    expect(await readFile(join(dir, ".git", "config"), "utf8")).not.toContain("hooksPath");
  });
});
