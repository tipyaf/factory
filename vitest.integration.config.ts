import { chmodSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig } from "vitest/config";
import { commandTempRoot } from "./packages/kernel/src/story/sandbox.ts";

// A sandboxed command cannot work in a folder under /private/var/folders, where macOS puts os.tmpdir(): the fixtures of
// the integration tests live under /private/tmp instead. Inside a sandbox the outer run's TMPDIR is kept.
const tmp = realpathSync(tmpdir());
const root = commandTempRoot(tmp, process.platform, realpathSync(homedir()));
if (root !== tmp) process.env["TMPDIR"] = root;

// The box guard (REQ-051/S-4) refuses project code on a computer that never accepted the risk: the tests get a valid record
// in a fresh folder under the temporary root, named by FX_BOX_RISK_FILE, which the workers inherit.
const riskFile = join(mkdtempSync(join(root, "fx-risk-")), "risk-accepted.json");
writeFileSync(riskFile, `${JSON.stringify({ format: 1, accepted_at: new Date().toISOString() })}\n`, { mode: 0o600 });
chmodSync(riskFile, 0o600);
process.env["FX_BOX_RISK_FILE"] = riskFile;

/** Integration tests: file system, git, child processes, the CLI entry point (TST-004). */
export default defineConfig({
  test: {
    include: ["packages/*/test/integration/**/*.test.ts", "scripts/test/integration/**/*.test.ts"],
    allowOnly: false,
    passWithNoTests: true,
    reporters: ["verbose"],
    // Guards against a hang only: a test that is slow on a loaded computer is never cut for its duration (rule of
    // 2026-12-30). A test or a hook writes no limit of its own under these two; all four integration configs use them.
    testTimeout: 1_800_000,
    hookTimeout: 600_000,
  },
});
