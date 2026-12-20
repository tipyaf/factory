import { tmpdir } from "node:os";
import { realpathSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { delimiter, dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { runChecks } from "../../../src/loop/green.ts";
import { lintFiles, redTypeCheck } from "../../../src/loop/red.ts";
import { openStory } from "../../../src/loop/story-context.ts";
import { runStoryTests, runTestChecks, storyTestPaths } from "../../../src/loop/story-tests.ts";
import { shellQuote } from "../../support/host-engine.ts";
import { fx, RED_TEST, RED_TEST_FILE, TARGET, withStoryRepo } from "../../support/story-repo.ts";

/** Real path of the OS temp folder (symlinks resolved): the parent of every temporary folder of this test. */
function testTempRoot(): string {
  return realpathSync(tmpdir());
}

const PROFILE = [
  "format: 1",
  "runners:",
  '  unit: { command: "pnpm vitest run {files}" }',
  "rules:",
  '  - { id: CODE-001, check: "pnpm rule" }',
  "test_checks:",
  '  - { id: TST-003, check: "pnpm check" }',
  "",
].join("\n");

function restore(name: "HOME" | "PATH", value: string | undefined): void {
  if (value === undefined) Reflect.deleteProperty(process.env, name);
  else process.env[name] = value;
}

const COMMANDS = ["vitest", "check", "rule", "exec eslint", "exec tsc"];

describe.runIf(process.platform === "darwin")("REQ-026/S-3 the story loop's commands", () => {
  it("REQ-026/S-3/AC-4 run sandboxed: they cannot read the home folder nor write outside the worktree", async () => {
    const canary = `FXCANARYSSH${randomUUID().replace(/-/g, "")}`;
    const home = await realpath(await mkdtemp(join(testTempRoot(), "fx-home-")));
    const tools = await realpath(await mkdtemp(join(testTempRoot(), "fx-pnpm-")));
    const outside = await realpath(await mkdtemp(join(testTempRoot(), "fx-outside-")));
    const saved = { HOME: process.env["HOME"], PATH: process.env["PATH"] };
    try {
      await withStoryRepo(
        async (repo) => {
          const start = await fx(["story", "start", TARGET], repo.root);
          expect(start.code, start.stdout + start.stderr).toBe(0);
          const worktree = await realpath(join(repo.worktrees, "REQ-010-S-1"));
          const sshCanary = join(home, ".ssh", "id_canary");
          await mkdir(dirname(sshCanary), { recursive: true });
          await writeFile(sshCanary, canary);
          const log = join(worktree, "ran.log");
          const bin = join(tools, "bin");
          await mkdir(bin, { recursive: true });
          await writeFile(
            join(bin, "pnpm"),
            [
              "#!/bin/sh",
              `echo "$*" >> ${shellQuote(log)}`,
              `echo x > ${shellQuote(outside)}/pnpm-$$ 2>/dev/null`,
              `cat ${shellQuote(sshCanary)} >> ${shellQuote(log)} 2>/dev/null`,
              "exit 0",
              "",
            ].join("\n"),
            { mode: 0o755 },
          );
          await mkdir(dirname(join(worktree, RED_TEST_FILE)), { recursive: true });
          await writeFile(join(worktree, RED_TEST_FILE), RED_TEST);
          await writeFile(join(worktree, "eslint.config.js"), "export default [];\n");
          await writeFile(join(worktree, "packages", "kernel", "tsconfig.json"), JSON.stringify({ compilerOptions: { strict: true, noEmit: true }, include: ["src", "test"] }));

          process.env["HOME"] = home;
          process.env["PATH"] = `${bin}${delimiter}${saved.PATH ?? ""}`;
          const context = await openStory(repo.root, TARGET);
          if (Array.isArray(context)) throw new Error(JSON.stringify(context));
          await runStoryTests(context, worktree, await storyTestPaths(context, worktree));
          await runTestChecks(context, worktree);
          await runChecks(context);
          await lintFiles(worktree, [RED_TEST_FILE], repo.root);
          await redTypeCheck(context, [RED_TEST_FILE], "packages/kernel/test");

          const text = await readFile(log, "utf8").catch(() => "");
          const lines = text.split("\n").filter((line) => line !== "");
          for (const command of COMMANDS) expect(lines.some((line) => line.startsWith(command)), `${command} in ${text}`).toBe(true);
          for (const line of lines) expect(COMMANDS.some((command) => line.startsWith(command)), line).toBe(true);
          expect(text).not.toContain(canary);
          expect((await readdir(outside)).filter((name) => name.startsWith("pnpm-"))).toEqual([]);
        },
        { ".factory/profiles/node-ts.yaml": PROFILE },
      );
    } finally {
      restore("HOME", saved.HOME);
      restore("PATH", saved.PATH);
      await rm(home, { recursive: true, force: true });
      await rm(tools, { recursive: true, force: true });
      await rm(outside, { recursive: true, force: true });
    }
  });
});
