import { configDefaults, defineConfig, mergeConfig } from "vitest/config";
import base from "./vitest.config.ts";

/**
 * Unit tests as Stryker runs them (`pnpm mutation`). Stryker instruments the source files it mutates in its sandbox,
 * so a test that reads source text from disk sees the instrumented text and fails the initial test run.
 * `equivalents.test.ts` (REQ-017/S-4) reads the line each entry of `.factory/mutation/equivalent.yaml` names: it runs
 * in `pnpm test`, not under Stryker.
 */
export default mergeConfig(
  base,
  defineConfig({
    test: {
      exclude: [...configDefaults.exclude, "packages/kernel/test/unit/measure/equivalents.test.ts"],
    },
  }),
);
