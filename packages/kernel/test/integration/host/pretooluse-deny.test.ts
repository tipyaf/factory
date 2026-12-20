import { existsSync, realpathSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { describe, expect, it } from "vitest";
import { startFakeModel, type ScriptedToolCall } from "../../support/fake-model.ts";
import { onPath, pinnedClaude, runEngine, shellQuote } from "../../support/host-engine.ts";
import { repoRoot } from "../../support/temp-workspace.ts";

/** Real path of the OS temp folder (symlinks resolved): the parent of every temporary folder of this test. */
function testTempRoot(): string {
  return realpathSync(tmpdir());
}

const COPIED = [join(".claude", "settings.json"), join(".claude", "context-guard.json"), join("scripts", "context-guard.mjs")];

describe.runIf(process.platform === "darwin")("REQ-043/S-4 Claude Code acts on the context guard's deny", () => {
  it("REQ-043/S-4/AC-5 in bypassPermissions a Bash call at 62 % does not run and the model gets the guard's reason", async () => {
    const pinned = pinnedClaude();
    // The engine runs with a short PATH, so the command is resolved here, on the test process PATH.
    const claude = isAbsolute(pinned) ? pinned : onPath(pinned);
    const home = await realpath(await mkdtemp(join(tmpdir(), "fx-host-home-")));
    const tempDir = await mkdtemp(join(testTempRoot(), "fx-agent-"));
    try {
      const run = join(home, "run");
      for (const file of COPIED) {
        await mkdir(dirname(join(run, file)), { recursive: true });
        await copyFile(join(repoRoot, file), join(run, file));
      }
      const handoffs = join(home, "handoffs");
      await mkdir(handoffs);
      const marker = join(home, "marker");
      await writeFile(join(home, ".claude.json"), JSON.stringify({ hasCompletedOnboarding: true, projects: { [run]: { hasTrustDialogAccepted: true } } }));
      // A harmless Read comes first, so the Bash call comes in a later turn whose usage is in the transcript.
      const script: ScriptedToolCall[] = [
        { id: "ac5-read", name: "Read", input: { file_path: join(run, ".claude", "settings.json") } },
        { id: "ac5-bash", name: "Bash", input: { command: `touch ${shellQuote(marker)}`, description: "Touch the marker" } },
      ];
      const model = await startFakeModel(script, { inputTokens: 248_000 });
      try {
        const engine = await runEngine({
          invocation: {
            command: claude,
            args: ["-p", "--output-format", "stream-json", "--verbose", "--permission-mode", "bypassPermissions", "--strict-mcp-config", "--model", "claude-fake-model"],
            cwd: run,
            stdin: "Run the commands.",
            env: {
              PATH: [dirname(await realpath(process.execPath)), "/usr/bin", "/bin"].join(":"),
              HOME: home,
              LANG: "en_US.UTF-8",
              CLAUDE_PROJECT_DIR: run,
              FACTORY_HANDOFF_DIR: handoffs,
              FACTORY_CONTEXT_GUARD_DIR: join(home, "guard"),
              FACTORY_CONTEXT_GUARD_CONFIG: join(home, "none.json"),
              XDG_CONFIG_HOME: tempDir,
              CLAUDE_CODE_TMPDIR: tempDir,
            },
          },
          home,
          baseUrl: model.url,
        });
        const result = model.results.get("ac5-bash");
        expect(result, `${engine.stdout}${engine.stderr}`).toBeDefined();
        expect(existsSync(marker)).toBe(false);
        expect(result?.text).toContain("[context-guard] Context at 62 % (stop 60 %): new work is refused");
      } finally {
        await model.close();
      }
    } finally {
      await rm(tempDir, { recursive: true, force: true });
      await rm(home, { recursive: true, force: true });
    }
  });
});
