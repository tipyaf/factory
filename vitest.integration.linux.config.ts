import { configDefaults, defineConfig } from "vitest/config";
import { macosTestsOfConfig } from "./scripts/test-platform.ts";
import base from "./vitest.integration.config.ts";

/** The integration tests that work off macOS: all of them but the files that need macOS. */
export default defineConfig({
  test: { ...base.test, exclude: [...configDefaults.exclude, ...macosTestsOfConfig(import.meta.dirname)] },
});
