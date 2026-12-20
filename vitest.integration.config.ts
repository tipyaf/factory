import { realpathSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { defineConfig } from "vitest/config";
import { commandTempRoot } from "./packages/kernel/src/story/sandbox.ts";

// A sandboxed command cannot work in a folder under /private/var/folders, where macOS puts os.tmpdir(): the fixtures of
// the integration tests live under /private/tmp instead. Inside a sandbox the outer run's TMPDIR is kept.
const tmp = realpathSync(tmpdir());
const root = commandTempRoot(tmp, process.platform, realpathSync(homedir()));
if (root !== tmp) process.env["TMPDIR"] = root;

/** Integration tests: file system, git, child processes, the CLI entry point (TST-004). */
export default defineConfig({
  test: {
    include: ["packages/*/test/integration/**/*.test.ts", "scripts/test/integration/**/*.test.ts"],
    allowOnly: false,
    passWithNoTests: true,
    reporters: ["verbose"],
    testTimeout: 180_000,
    hookTimeout: 60_000,
  },
});
