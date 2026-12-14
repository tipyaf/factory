import { execFileSync } from "node:child_process";
import { cp, mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildInvocation } from "../../../src/engine/claude-code.ts";
import { hiddenPaths, makeTempDir, readablePaths, removeTempDir } from "../../../src/engine/sandbox-paths.ts";
import { linkDependencies } from "../../../src/loop/start.ts";
import { startFakeModel } from "../../support/fake-model.ts";
import { pinnedClaude, runEngine } from "../../support/host-engine.ts";
import { repoRoot } from "../../support/temp-workspace.ts";

const STORY_TEST = 'pnpm exec vitest run -c vitest.integration.config.ts packages/kernel/test/integration/story/fix-test-gap.test.ts -t "REQ-024/S-4/AC-1"';

/** A fresh folder under `/private/tmp`, else under the process's own `TMPDIR` when `/private/tmp` cannot be written. */
async function worktreeFolder(): Promise<string> {
  const dir = await mkdtemp("/private/tmp/fx-sandbox-wt-").catch((error: unknown) => {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "EPERM" || code === "EACCES") return mkdtemp(join(tmpdir(), "fx-sandbox-wt-"));
    throw error;
  });
  return realpath(dir);
}

/** Copies the files the checkout under test tracks, as they are on disk, into `worktree`. */
async function copyTrackedFiles(worktree: string): Promise<void> {
  const files = execFileSync("git", ["ls-files", "-z"], { cwd: repoRoot, encoding: "utf8" }).split("\0").filter((file) => file !== "");
  for (const file of files) {
    await mkdir(dirname(join(worktree, file)), { recursive: true });
    await cp(join(repoRoot, file), join(worktree, file), { verbatimSymlinks: true }).catch((error: unknown) => {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    });
  }
}

describe("REQ-026/S-2 the story loop's own tests inside an agent's sandbox", () => {
  it("REQ-026/S-2/AC-2 the home folder is out of reach and a story loop test passes", async () => {
    const claude = pinnedClaude();
    const home = homedir();
    const installed = dirname(await realpath(join(repoRoot, "node_modules")));
    const worktree = await worktreeFolder();
    const config = await realpath(await mkdtemp(join(tmpdir(), "fx-claude-config-")));
    // As `runAgent` does: this run's own folder exists when the hidden paths are computed.
    const tempDir = await makeTempDir();
    const hidden = await hiddenPaths();
    try {
      expect(hidden).not.toContain(tempDir);
      await copyTrackedFiles(worktree);
      await linkDependencies(installed, worktree);
      await writeFile(join(config, ".claude.json"), JSON.stringify({ hasCompletedOnboarding: true, projects: { [worktree]: { hasTrustDialogAccepted: true } } }));
      const pathVariable = process.env["PATH"] ?? "";
      const model = await startFakeModel([
        { id: "ac2-home", name: "Bash", input: { command: 'ls "$HOME" > /dev/null; echo "home=$?"', description: "List the home folder" } },
        { id: "ac2-test", name: "Bash", input: { command: STORY_TEST, description: "Run a story loop test", timeout: 600_000 } },
      ]);
      try {
        const invocation = buildInvocation({
          bin: claude,
          playbook: "You run the commands you are given.",
          prompt: "Run the commands.",
          workdir: worktree,
          root: installed,
          readablePaths: await readablePaths(installed, pathVariable),
          hiddenPaths: hidden,
          tempDir,
          writablePaths: ["packages/kernel/test/**"],
          readOnlyPaths: [],
          model: "claude-fake-model",
          env: { PATH: pathVariable, HOME: home, LANG: "en_US.UTF-8", CLAUDE_CONFIG_DIR: config },
        });
        const engine = await runEngine({ invocation, home, baseUrl: model.url });
        const listed = model.results.get("ac2-home");
        const tested = model.results.get("ac2-test");
        expect(listed, engine.stdout + engine.stderr).toBeDefined();
        expect(tested, engine.stdout + engine.stderr).toBeDefined();
        const status = /home=(\d+)/.exec(listed?.text ?? "")?.[1];
        expect(status, listed?.text).toBeDefined();
        expect(status).not.toBe("0");
        expect(tested?.isError, tested?.text).toBe(false);
        expect(tested?.text).toContain("1 passed");
      } finally {
        await model.close();
      }
    } finally {
      await removeTempDir(tempDir);
      await rm(worktree, { recursive: true, force: true });
      await rm(config, { recursive: true, force: true });
    }
  }, 900_000);
});
