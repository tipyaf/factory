import { defineConfig } from "vitest/config";
import { readMacosList } from "./scripts/test-platform.ts";
import base from "./vitest.integration.config.ts";

/** The integration tests that need macOS: only the files of scripts/macos-integration-tests.txt. */
export default defineConfig({
  test: { ...base.test, include: readMacosList(import.meta.dirname) },
});
