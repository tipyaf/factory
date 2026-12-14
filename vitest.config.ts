import { defineConfig } from "vitest/config";

/** Unit tests: pure logic, no I/O (TST-004). */
export default defineConfig({
  test: {
    include: ["packages/*/test/unit/**/*.test.ts", "scripts/test/unit/**/*.test.ts"],
    allowOnly: false,
    passWithNoTests: true,
    reporters: ["verbose"],
  },
});
