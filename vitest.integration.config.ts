import { defineConfig } from "vitest/config";

/** Integration tests: file system, git, child processes, the CLI entry point (TST-004). */
export default defineConfig({
  test: {
    include: ["packages/*/test/integration/**/*.test.ts"],
    allowOnly: false,
    passWithNoTests: true,
    reporters: ["verbose"],
    testTimeout: 180_000,
    hookTimeout: 60_000,
  },
});
