import { defineConfig } from "vitest/config";
import { readMacosList } from "./scripts/test-platform.ts";
import base from "./vitest.integration.config.ts";

/**
 * The integration tests of the macOS job: the files of scripts/macos-integration-tests.txt, and the top-level files of the
 * host folders, which run on both platforms and keep their Seatbelt assertions in darwin blocks.
 */
export default defineConfig({
  test: {
    ...base.test,
    include: [
      ...readMacosList(import.meta.dirname),
      "packages/kernel/test/integration/host/*.test.ts",
      "packages/core/test/integration/host/*.test.ts",
    ],
  },
});
