import { defineConfig } from "vitest/config";
import { macProofOfConfig } from "./scripts/test-platform.ts";
import base from "./vitest.integration.config.ts";

/**
 * The integration tests of the macOS job: the files that need macOS and the files for both systems (scripts/test-platform.ts),
 * and the top-level files of the host folders: those that do not need macOS run on both platforms and keep their Seatbelt
 * assertions in darwin blocks. No file is named here: the computation is the only other way in.
 */
export default defineConfig({
  test: {
    ...base.test,
    include: [
      ...macProofOfConfig(import.meta.dirname),
      "packages/kernel/test/integration/host/*.test.ts",
      "packages/core/test/integration/host/*.test.ts",
      "scripts/test/integration/host/*.test.ts",
    ],
  },
});
