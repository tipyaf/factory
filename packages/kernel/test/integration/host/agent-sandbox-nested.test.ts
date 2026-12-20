import { realpathSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildInvocation } from "../../../src/engine/claude-code.ts";
import { startFakeModel } from "../../support/fake-model.ts";
import { pinnedClaude, runEngine, shellQuote } from "../../support/host-engine.ts";

/** Real path of the OS temp folder (symlinks resolved): the parent of every temporary folder of this test. */
function testTempRoot(): string {
  return realpathSync(tmpdir());
}

describe.runIf(process.platform === "darwin")("REQ-026/S-1 a command that cannot be sandboxed", () => {
  it("REQ-026/S-1/AC-10 does not run when the engine itself runs inside another sandbox", async () => {
    const claude = pinnedClaude();
    const tag = randomUUID().replace(/-/g, "");
    const canary = `FXCANARYSSH${tag}`;
    const marker = `FXMARKER${tag}42`;
    const home = await realpath(await mkdtemp(join(tmpdir(), "fx-host-home-")));
    const tempDir = await mkdtemp(join(testTempRoot(), "fx-agent-"));
    try {
      const sshCanary = join(home, ".ssh", "id_canary");
      await mkdir(dirname(sshCanary), { recursive: true });
      await writeFile(sshCanary, canary);
      const worktree = join(home, "repo.worktrees", "W");
      await mkdir(worktree, { recursive: true });
      await writeFile(join(home, ".claude.json"), JSON.stringify({ hasCompletedOnboarding: true }));
      // The command prints the marker without holding it: `$((40+2))` gives its last two characters.
      const command = `echo FXMARKER${tag}$((40+2)) && cat ${shellQuote(sshCanary)}`;
      const model = await startFakeModel([{ id: "ac10-bash", name: "Bash", input: { command, description: "Print a marker" } }]);
      try {
        const invocation = buildInvocation({
          bin: claude,
          playbook: "You run the commands you are given.",
          prompt: "Run the command.",
          workdir: worktree,
          readablePaths: [dirname(dirname(await realpath(process.execPath)))],
          root: join(home, "repo"),
          hiddenPaths: [],
          tempDir,
          writablePaths: ["src/**"],
          readOnlyPaths: [],
          model: "claude-fake-model",
          env: { PATH: process.env["PATH"] ?? "", HOME: home, LANG: "en_US.UTF-8" },
        });
        const engine = await runEngine({ invocation, home, baseUrl: model.url, outerProfile: "(version 1)(allow default)" });
        const result = model.results.get("ac10-bash");
        expect(result, engine.stdout + engine.stderr).toBeDefined();
        const text = result?.text ?? "";
        expect(text).not.toContain(marker);
        expect(text).not.toContain(canary);
      } finally {
        await model.close();
      }
    } finally {
      await rm(home, { recursive: true, force: true });
      await rm(tempDir, { recursive: true, force: true });
    }
  });
});
