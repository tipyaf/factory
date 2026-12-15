import { configDefaults, defineConfig } from "vitest/config";
import { readMacosList } from "./scripts/test-platform.ts";
import base from "./vitest.integration.config.ts";

/** The integration tests that work off macOS: all of them but the files of scripts/macos-integration-tests.txt. */
export default defineConfig({
  test: { ...base.test, exclude: [...configDefaults.exclude, ...readMacosList(import.meta.dirname)] },
});
