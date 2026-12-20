import { tmpdir } from "node:os";
import { realpathSync } from "node:fs";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { delimiter, dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkRequest } from "../../../src/loop/request-check.ts";
import { appendLine, git, STEPS, withStoryRepo, type StoryRepo } from "../../support/story-repo.ts";

/** Real path of the OS temp folder (symlinks resolved): the parent of every temporary folder of this test. */
function testTempRoot(): string {
  return realpathSync(tmpdir());
}

const INTEGRATION = "fx/REQ-010/integration";
const B_TEST = "packages/kernel/test/integration/b.test.ts";
const C_TEST = "packages/kernel/test/integration/host/c.test.ts";
const TEST = 'import { expect, it } from "vitest";\nit("REQ-010/S-1/AC-1 runs", () => { expect(1).toBe(1); });\n';

const PROFILE = ["format: 1", "runners:", '  integration: { command: "pnpm vitest run {files}" }', ""].join("\n");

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

describe.runIf(process.platform === "darwin")("REQ-026/S-7 the request check never runs a host test", () => {
  it("REQ-026/S-7/AC-3 the integration runner check runs b.test.ts, and no check runs the host folder's c.test.ts", async () => {
    const tools = await realpath(await mkdtemp(join(testTempRoot(), "fx-pnpm-")));
    const savedPath = process.env["PATH"];
    try {
      await withStoryRepo(
        async (repo) => {
          await integrate(repo, { [B_TEST]: TEST, [C_TEST]: TEST });
          const bin = join(tools, "bin");
          await mkdir(bin, { recursive: true });
          await writeFile(join(bin, "pnpm"), ["#!/bin/sh", 'echo "$*"', "exit 0", ""].join("\n"), { mode: 0o755 });
          process.env["PATH"] = `${bin}${delimiter}${savedPath ?? ""}`;
          const outcome = await checkRequest(repo.root, "REQ-010", () => "2026-12-14T11:00:00.000Z");
          if (!outcome.ok) throw new Error(JSON.stringify(outcome.problems));
          const runner = outcome.run.checks.find((check) => check.name === "integration tests");
          expect(runner, JSON.stringify(outcome.run.checks)).toBeDefined();
          expect(runner?.output ?? "").toContain("b.test.ts");
          for (const check of outcome.run.checks) expect(check.output, check.name).not.toContain("c.test.ts");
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
