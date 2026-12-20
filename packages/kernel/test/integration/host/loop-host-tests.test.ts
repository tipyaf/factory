import { tmpdir } from "node:os";
import { realpathSync } from "node:fs";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { delimiter, dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { runChecks } from "../../../src/loop/green.ts";
import { openStory } from "../../../src/loop/story-context.ts";
import { storyTestPaths } from "../../../src/loop/story-tests.ts";
import { shellQuote } from "../../support/host-engine.ts";
import { fx, TARGET, withStoryRepo } from "../../support/story-repo.ts";

/** Real path of the OS temp folder (symlinks resolved): the parent of every temporary folder of this test. */
function testTempRoot(): string {
  return realpathSync(tmpdir());
}

const PROFILE = [
  "format: 1",
  "runners:",
  '  unit: { command: "pnpm vitest run {files}" }',
  '  integration: { command: "pnpm vitest run {files}" }',
  "rules:",
  '  - { id: CODE-001, check: "pnpm rule" }',
  "test_checks:",
  '  - { id: TST-003, check: "pnpm check" }',
  "",
].join("\n");

const SOURCE = "packages/kernel/src/a.ts";
const LOOP_TEST = "packages/kernel/test/integration/a.test.ts";
const HOST_TEST = "packages/kernel/test/integration/host/a.test.ts";

function testOf(source: string): string {
  return [
    'import { expect, it } from "vitest";',
    `import { a } from "${source}";`,
    'it("REQ-010/S-1/AC-1 doubles", () => { expect(a).toBe(1); });',
    "",
  ].join("\n");
}

describe.runIf(process.platform === "darwin")("REQ-026/S-7 the loop never runs a host test", () => {
  it("REQ-026/S-7/AC-2 the story's test paths and the green step's checks leave the host test out, and fx check impacted still lists it", async () => {
    const tools = await realpath(await mkdtemp(join(testTempRoot(), "fx-pnpm-")));
    const savedPath = process.env["PATH"];
    try {
      await withStoryRepo(
        async (repo) => {
          const start = await fx(["story", "start", TARGET], repo.root);
          expect(start.code, start.stdout + start.stderr).toBe(0);
          const worktree = await realpath(join(repo.worktrees, "REQ-010-S-1"));
          const files = { [SOURCE]: "export const a = 1;\n", [LOOP_TEST]: testOf("../../src/a.ts"), [HOST_TEST]: testOf("../../../src/a.ts") };
          for (const [path, text] of Object.entries(files)) {
            await mkdir(dirname(join(worktree, path)), { recursive: true });
            await writeFile(join(worktree, path), text);
          }
          const log = join(worktree, "ran.log");
          const bin = join(tools, "bin");
          await mkdir(bin, { recursive: true });
          await writeFile(join(bin, "pnpm"), ["#!/bin/sh", `echo "$*" >> ${shellQuote(log)}`, "exit 0", ""].join("\n"), { mode: 0o755 });
          process.env["PATH"] = `${bin}${delimiter}${savedPath ?? ""}`;

          const context = await openStory(repo.root, TARGET);
          if (Array.isArray(context)) throw new Error(JSON.stringify(context));
          const paths = await storyTestPaths(context, worktree);
          expect(paths).toContain(LOOP_TEST);
          expect(paths).not.toContain(HOST_TEST);
          await runChecks(context);
          const text = await readFile(log, "utf8").catch(() => "");
          const lines = text.split("\n").filter((line) => line !== "");
          expect(lines.some((line) => line.includes("integration/a.test.ts")), text).toBe(true);
          for (const line of lines) expect(line).not.toContain("host/a.test.ts");

          const impacted = await fx(["check", "impacted", SOURCE], worktree);
          expect(impacted.code, impacted.stdout + impacted.stderr).toBe(0);
          const listed = impacted.stdout.split("\n").map((line) => line.trim());
          expect(listed).toContain(LOOP_TEST);
          expect(listed).toContain(HOST_TEST);
        },
        { ".factory/profiles/node-ts.yaml": PROFILE },
      );
    } finally {
      if (savedPath === undefined) Reflect.deleteProperty(process.env, "PATH");
      else process.env["PATH"] = savedPath;
      await rm(tools, { recursive: true, force: true });
    }
  });
});
