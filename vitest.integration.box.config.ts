import { defineConfig } from "vitest/config";
import linux from "./vitest.integration.linux.config.ts";

/** The Linux integration tests without those of test/integration/host/, which start their own sandbox (REQ-048 S-1). */
export default defineConfig({
  test: { ...linux.test, exclude: [...(linux.test?.exclude ?? []), "packages/*/test/integration/host/**"] },
});
