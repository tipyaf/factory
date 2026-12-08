import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fakeClaude, fx, git, RED_TEST, RED_TEST_FILE, TARGET, withStoryRepo } from "../../support/story-repo.ts";

const ESLINT_CONFIG = { "eslint.config.js": 'import tseslint from "typescript-eslint";\nexport default tseslint.config(...tseslint.configs.recommended);\n' };
const UNUSED = RED_TEST + "const unused = 1;\n";

async function red(root: string, tests: readonly string[]): Promise<{ code: number; output: string; prompts: string[] }> {
  const fake = await fakeClaude(join(root, "..", "fake"), tests.map((text) => ({ write: { [RED_TEST_FILE]: text } })));
  const start = await fx(["story", "start", TARGET], root);
  if (start.code !== 0) throw new Error(start.stdout + start.stderr);
  const result = await fx(["story", "red", TARGET], root, fake.env);
  return { code: result.code, output: result.stdout + result.stderr, prompts: await fake.prompts() };
}

// Hotfix outside the story loop (lot 1.2, user choice A): no AC owns the red gate's lint yet.
describe("red gate lint on the story's test files", () => {
  it("sends a lint error in a red test back to the test author", async () => {
    await withStoryRepo(async (repo) => {
      const result = await red(repo.root, [UNUSED, RED_TEST]);
      expect(result.code, result.output).toBe(0);
      expect(result.prompts).toHaveLength(2);
      expect(result.prompts[1]).toContain(`RED_LINT ${RED_TEST_FILE}:5 @typescript-eslint/no-unused-vars`);
      expect(await git(["show", "fx/REQ-010/S-1:" + RED_TEST_FILE], repo.root)).toBe(RED_TEST.trimEnd());
    }, ESLINT_CONFIG);
  });

  it("skips the lint when the project has no ESLint config", async () => {
    await withStoryRepo(async (repo) => {
      const result = await red(repo.root, [UNUSED]);
      expect(result.code, result.output).toBe(0);
      expect(result.prompts).toHaveLength(1);
    });
  });
});
