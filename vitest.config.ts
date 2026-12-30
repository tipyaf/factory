import { defineConfig } from "vitest/config";
import { watchReporters } from "./vitest.watch.ts";

/** Unit tests: pure logic, no I/O (TST-004). */
export default defineConfig({
  test: {
    include: ["packages/*/test/unit/**/*.test.ts", "scripts/test/unit/**/*.test.ts"],
    allowOnly: false,
    passWithNoTests: true,
    reporters: watchReporters(import.meta.dirname),
    // No limit per test or per hook, as in the integration tests (ADR-0076).
    testTimeout: 0,
    hookTimeout: 0,
  },
});
