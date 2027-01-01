import { configDefaults, defineConfig, mergeConfig } from "vitest/config";
import base from "./vitest.config.ts";

/**
 * Unit tests as Stryker runs them (`pnpm mutation`). Stryker instruments the source files it mutates in its sandbox,
 * so a test that reads source text from disk sees the instrumented text and fails the initial test run.
 * `equivalents.test.ts` (REQ-017/S-4) looks for the text of each entry of `.factory/mutation/equivalent.yaml` in its file:
 * it runs in `pnpm test`, not under Stryker. Likewise `run-specs-plan.test.ts` (REQ-030/S-7/AC-2) reads `gate/run.ts` to find
 * the text of its recorded equivalent mutants.
 */
export default mergeConfig(
  base,
  defineConfig({
    test: {
      exclude: [...configDefaults.exclude, "packages/kernel/test/unit/measure/equivalents.test.ts", "packages/kernel/test/unit/gate/run-specs-plan.test.ts"],
    },
  }),
);
