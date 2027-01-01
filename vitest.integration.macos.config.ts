import { defineConfig } from "vitest/config";
import { macosTestsOfConfig } from "./scripts/test-platform.ts";
import base from "./vitest.integration.config.ts";

/**
 * The integration tests of the macOS job: the files that need macOS (scripts/test-platform.ts), and the top-level files of the
 * host folders, which run on both platforms and keep their Seatbelt assertions in darwin blocks. The watcher's tests run on
 * both too: their macOS branch reads the process table with `ps`, which no sandbox of a request check allows. So do the tests
 * of a discard: only macOS gives a tracked file with a decomposed letter another name, and only Linux keeps some names apart.
 */
export default defineConfig({
  test: {
    ...base.test,
    include: [
      ...macosTestsOfConfig(import.meta.dirname),
      "packages/kernel/test/integration/host/*.test.ts",
      "packages/core/test/integration/host/*.test.ts",
      "packages/kernel/test/integration/story/discard-copy.test.ts",
      "scripts/test/integration/watch-run.test.ts",
    ],
  },
});
