import { existsSync } from "node:fs";
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { fakeClaude, fx, RED_TEST, RED_TEST_FILE, TARGET, withStoryRepo } from "../../support/story-repo.ts";

/**
 * Writes an executable `pnpm` at `path` for the story's `pnpm vitest …` runners. It runs the worktree's own Vitest with
 * this Node.js, both inside what the kernel opens: it must not hand over to the machine's `pnpm`, which may lie under
 * the home folder, and the command sandbox hides that folder.
 */
async function pnpmScript(path: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const script = ["#!/bin/sh", '[ "$1" = vitest ] || exit 2', "shift", `exec "${process.execPath}" node_modules/vitest/vitest.mjs "$@"`, ""].join("\n");
  await writeFile(path, script, { mode: 0o755 });
}

function settingsOf(args: readonly string[]): { sandbox?: { enabled?: unknown; allowUnsandboxedCommands?: unknown; filesystem?: { allowRead?: unknown } } } {
  return JSON.parse(args[args.indexOf("--settings") + 1] ?? "{}") as { sandbox?: { enabled?: unknown; allowUnsandboxedCommands?: unknown; filesystem?: { allowRead?: unknown } } };
}

function escaped(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

describe("REQ-026/S-1 every agent run of the loop is sandboxed", () => {
  it("REQ-026/S-1/AC-4 every agent call gets the sandbox, its readable paths and its temporary folder", async () => {
    await withStoryRepo(async (repo) => {
      const parent = dirname(repo.root);
      const fake = await fakeClaude(join(parent, "fake"), [{ write: { [RED_TEST_FILE]: RED_TEST } }]);
      await pnpmScript(join(parent, "relbin", "pnpm"));
      const pnpmPackage = join(parent, "pnpm-home", "lib", "pnpm");
      await pnpmScript(join(pnpmPackage, "bin", "pnpm.cjs"));
      const pnpmBin = join(parent, "pnpm-home", "bin");
      await mkdir(pnpmBin, { recursive: true });
      await symlink(join(pnpmPackage, "bin", "pnpm.cjs"), join(pnpmBin, "pnpm"));
      const start = await fx(["story", "start", TARGET], repo.root, fake.env);
      expect(start.code, start.stdout + start.stderr).toBe(0);
      const path = ["", "../relbin", pnpmBin, process.env["PATH"] ?? ""].join(delimiter);
      const result = await fx(["story", "red", TARGET], repo.root, { ...fake.env, PATH: path });
      expect(result.code, result.stdout + result.stderr).toBe(0);
      const root = await realpath(repo.root);
      const expected = [
        await realpath(join(repo.worktrees, "REQ-010-S-1")),
        join(root, "node_modules"),
        join(root, "packages", "kernel", "node_modules"),
        dirname(dirname(await realpath(process.execPath))),
        pnpmBin,
        await realpath(pnpmPackage),
      ];
      const calls = (await fake.calls()).filter((call) => "prompt" in call);
      expect(calls.length).toBeGreaterThan(0);
      for (const call of calls) {
        const args = call["args"] as string[];
        const { sandbox } = settingsOf(args);
        expect(sandbox?.enabled).toBe(true);
        expect(sandbox?.allowUnsandboxedCommands).toBe(false);
        expect(args[args.indexOf("--setting-sources") + 1]).toBe("");
        expect(sandbox?.filesystem?.allowRead).toEqual(expected);
        expect(call["gitConfigGlobal"]).toBe("/dev/null");
        const xdg = String(call["xdgConfigHome"]);
        expect(xdg.startsWith("/private/tmp/"), xdg).toBe(true);
        expect(call["xdgConfigHomeExists"]).toBe(true);
        expect(existsSync(xdg)).toBe(false);
      }
    });
  });

  it("REQ-026/S-1/AC-5 a pnpm under the home folder's Library stops the run before the engine starts", async () => {
    const home = await realpath(await mkdtemp(join(tmpdir(), "fx-home-")));
    try {
      await withStoryRepo(async (repo) => {
        const fake = await fakeClaude(join(dirname(repo.root), "fake"), [{ write: { [RED_TEST_FILE]: RED_TEST } }]);
        const start = await fx(["story", "start", TARGET], repo.root);
        expect(start.code, start.stdout + start.stderr).toBe(0);
        await pnpmScript(join(home, "Library", "pnpm", "pnpm"));
        const path = [join(home, "Library", "pnpm"), process.env["PATH"] ?? ""].join(delimiter);
        const result = await fx(["story", "red", TARGET], repo.root, { ...fake.env, HOME: home, PATH: path });
        const output = result.stdout + result.stderr;
        expect(result.code, output).toBe(1);
        expect(output).toContain("ENGINE_SANDBOX_PATH_UNSAFE");
        expect(output).toMatch(new RegExp(`${escaped(join(home, "Library"))}(?!/)`));
        expect(await fake.calls()).toEqual([]);
      });
    } finally {
      await rm(home, { recursive: true, force: true });
    }
  });
});
