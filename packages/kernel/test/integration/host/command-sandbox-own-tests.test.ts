import { tmpdir } from "node:os";
import { realpathSync } from "node:fs";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import * as sandboxed from "../../../src/loop/sandboxed.ts";
import { linkDependencies } from "../../../src/loop/start.ts";
import { copyTrackedFiles } from "../../support/tracked-copy.ts";
import { repoRoot } from "../../support/temp-workspace.ts";

/** Real path of the OS temp folder (symlinks resolved): the parent of every temporary folder of this test. */
function testTempRoot(): string {
  return realpathSync(tmpdir());
}

interface CommandResult {
  readonly code: number;
  readonly output: string;
}

const { runSandboxed } = sandboxed as unknown as {
  readonly runSandboxed: (line: string, extraArgs: readonly string[], worktree: string, options: { readonly root: string; readonly scratch?: string }) => Promise<CommandResult>;
};

/** Command line, extra arguments, and whether it runs tests. */
const COMMANDS: readonly (readonly [string, readonly string[], boolean])[] = [
  ["pnpm typecheck", [], false],
  ["pnpm lint", [], false],
  ["node scripts/check-tests.ts", [], false],
  ["pnpm vitest run packages/kernel/test/unit/engine", [], true],
  // A kernel run inside bwrap refuses its own toolchain check on Linux (FIX-CANDIDATE 2.17): this nested fx case runs on macOS only.
  ...(process.platform === "darwin"
    ? [["pnpm vitest run -c vitest.integration.config.ts packages/kernel/test/integration/story/fix-test-gap.test.ts -t", ["REQ-024/S-4/AC-1"], true] as const]
    : []),
];

describe("REQ-026/S-3 the story loop's own commands in the command sandbox", () => {
  it("REQ-026/S-3/AC-6 the type check, the linter, the test checks and the tests pass", async () => {
    const installed = dirname(await realpath(join(repoRoot, "node_modules")));
    const worktree = await realpath(await mkdtemp(join(testTempRoot(), "fx-sandbox-wt-")));
    try {
      await copyTrackedFiles(worktree);
      await linkDependencies(installed, worktree);
      for (const [line, extra, tests] of COMMANDS) {
        const run = await runSandboxed(line, extra, worktree, { root: installed });
        expect(run.code, `${line}\n${run.output}`).toBe(0);
        if (tests) {
          expect(run.output, line).toMatch(/\d+ passed/);
          expect(run.output, line).not.toMatch(/\d+ failed/);
        }
      }
    } finally {
      await rm(worktree, { recursive: true, force: true });
    }
  }, 900_000);
});
