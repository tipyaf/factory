import { tmpdir } from "node:os";
import { realpathSync } from "node:fs";
import { mkdir, mkdtemp, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { delimiter, dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkRequest } from "../../../src/loop/request-check.ts";
import { shellQuote } from "../../support/host-engine.ts";
import { appendLine, git, STEPS, withStoryRepo, type StoryRepo } from "../../support/story-repo.ts";

/** Real path of the OS temp folder (symlinks resolved): the parent of every temporary folder of this test. */
function testTempRoot(): string {
  return realpathSync(tmpdir());
}

const INTEGRATION = "fx/REQ-010/integration";
const A_TEST = "packages/kernel/test/unit/a.test.ts";
const B_TEST = "packages/kernel/test/integration/b.test.ts";
const TEST = 'import { expect, it } from "vitest";\nit("REQ-010/S-1/AC-1 runs", () => { expect(1).toBe(1); });\n';

const PROFILE = [
  "format: 1",
  "runners:",
  '  unit: { command: "pnpm vitest run {files}" }',
  '  integration: { command: "pnpm vitest run {files}" }',
  "rules:",
  '  - { id: CODE-001, check: "pnpm rule" }',
  "test_checks:",
  '  - { id: TST-003, check: "pnpm check" }',
  "request_checks:",
  '  - { id: whole, check: "pnpm whole" }',
  "",
].join("\n");

/** Commits `files` on a new integration branch of REQ-010 and records both its stories landed. */
async function integrate(repo: StoryRepo, files: Readonly<Record<string, string>>): Promise<void> {
  const build = join(repo.root, "..", "build");
  await git(["worktree", "add", "-q", "-b", INTEGRATION, build, "main"], repo.root);
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(build, path)), { recursive: true });
    await writeFile(join(build, path), text);
  }
  await git(["add", "-A"], build);
  await git(["commit", "-q", "-m", "land(REQ-010)"], build);
  await git(["worktree", "remove", "--force", build], repo.root);
  for (const target of ["REQ-010/S-1", "REQ-010/S-2"]) await appendLine(repo.root, STEPS, { at: "2026-12-14T10:00:00.000Z", level: "L0", target, step: "landed" });
}

describe.runIf(process.platform === "darwin")("REQ-026/S-4 the request check's commands", () => {
  it("REQ-026/S-4/AC-2 the runners and checks run sandboxed: a fake pnpm runs each but cannot write outside", async () => {
    const tools = await realpath(await mkdtemp(join(testTempRoot(), "fx-pnpm-")));
    const outside = await realpath(await mkdtemp(join(testTempRoot(), "fx-outside-")));
    const savedPath = process.env["PATH"];
    try {
      await withStoryRepo(
        async (repo) => {
          await integrate(repo, { [A_TEST]: TEST, [B_TEST]: TEST });
          const bin = join(tools, "bin");
          await mkdir(bin, { recursive: true });
          await writeFile(join(bin, "pnpm"), ["#!/bin/sh", 'echo "$*"', `echo x > ${shellQuote(outside)}/pnpm-$$ 2>/dev/null`, "exit 0", ""].join("\n"), { mode: 0o755 });
          process.env["PATH"] = `${bin}${delimiter}${savedPath ?? ""}`;
          const outcome = await checkRequest(repo.root, "REQ-010", () => "2026-12-14T11:00:00.000Z");
          if (!outcome.ok) throw new Error(JSON.stringify(outcome.problems));
          const lines = outcome.run.checks.flatMap((check) => check.output.split("\n")).map((line) => line.trim());
          expect(lines.some((line) => line.startsWith("vitest run") && line.includes("a.test.ts")), lines.join("\n")).toBe(true);
          expect(lines.some((line) => line.startsWith("vitest run") && line.includes("b.test.ts")), lines.join("\n")).toBe(true);
          for (const name of ["check", "rule", "whole"]) expect(lines, name).toContain(name);
          expect((await readdir(outside)).filter((name) => name.startsWith("pnpm-"))).toEqual([]);
        },
        { ".factory/profiles/node-ts.yaml": PROFILE },
      );
    } finally {
      if (savedPath === undefined) Reflect.deleteProperty(process.env, "PATH");
      else process.env["PATH"] = savedPath;
      await rm(tools, { recursive: true, force: true });
      await rm(outside, { recursive: true, force: true });
    }
  });
});
