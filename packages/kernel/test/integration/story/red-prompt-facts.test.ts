import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fakeClaude, fx, PNPM_RUNNER, TARGET, withoutTestChecks, withStoryRepo } from "../../support/story-repo.ts";
import { repoRoot } from "../../support/temp-workspace.ts";

const PROFILE = ".factory/profiles/node-ts.yaml";
const TEST_FILE = "packages/kernel/test/unit/math.test.ts";
const SOURCE = [
  'import { expect, it } from "vitest";',
  'import { double, half } from "../../src/math.ts";',
  'it("REQ-010/S-1/AC-1 doubles", () => { expect(double(2)).toBe(4); });',
  'it("REQ-010/S-1/AC-2 halves", () => { expect(half(4)).toBe(2); });',
  "",
].join("\n");

describe("REQ-007/S-3 the red step fills the project facts", () => {
  it("REQ-007/S-3/AC-4 the test author's prompt names the test commands and the default budget", async () => {
    const profile = withoutTestChecks(await readFile(join(repoRoot, PROFILE), "utf8"), PNPM_RUNNER);
    await withStoryRepo(async (repo) => {
      const fake = await fakeClaude(join(repo.root, "..", "fake"), [{ write: { [TEST_FILE]: SOURCE } }]);
      const start = await fx(["story", "start", TARGET], repo.root);
      expect(start.code, start.stdout + start.stderr).toBe(0);
      await fx(["story", "red", TARGET], repo.root, fake.env);
      const prompts = await fake.prompts();
      expect(prompts[0]).toContain("## Project layout");
      expect(prompts[0]).toContain("packages/kernel/test/unit/");
      expect(prompts[0]).toContain("unit: pnpm vitest run <test files>");
      expect(prompts[0]).toContain("At most 3 tests per AC.");
    }, { [PROFILE]: profile });
  });
});
