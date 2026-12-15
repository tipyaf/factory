import { realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { configDefaults, defineConfig } from "vitest/config";
import { commandTempRoot } from "./packages/kernel/src/story/sandbox.ts";
import { readMacosList } from "./scripts/test-platform.ts";

// A sandboxed command cannot work in a folder under /private/var/folders, where macOS puts os.tmpdir(): the fixtures of
// the integration tests live under /private/tmp instead. Inside a sandbox the outer run's TMPDIR is kept.
const tmp = realpathSync(tmpdir());
if (commandTempRoot(tmp) !== tmp) process.env["TMPDIR"] = commandTempRoot(tmp);

// FX_INTEGRATION_SET picks the files: "linux" leaves out the files that need macOS, "macos" runs only those, anything
// else (the default, `pnpm test`) runs them all. The one list is scripts/macos-integration-tests.txt.
const set = process.env["FX_INTEGRATION_SET"];
const macosOnly = set === "linux" || set === "macos" ? readMacosList(import.meta.dirname) : [];

/** Integration tests: file system, git, child processes, the CLI entry point (TST-004). */
export default defineConfig({
  test: {
    include:
      set === "macos"
        ? macosOnly
        : ["packages/*/test/integration/**/*.test.ts", "scripts/test/integration/**/*.test.ts"],
    exclude: set === "linux" ? [...configDefaults.exclude, ...macosOnly] : configDefaults.exclude,
    allowOnly: false,
    passWithNoTests: true,
    reporters: ["verbose"],
    testTimeout: 180_000,
    hookTimeout: 60_000,
  },
});
