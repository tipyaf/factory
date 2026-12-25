import { mkdir, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fakeClaude, fx, git, RED_TEST, RED_TEST_FILE, TARGET, withStoryRepo } from "../../support/story-repo.ts";

const ESLINT_CONFIG = { "eslint.config.js": 'import tseslint from "typescript-eslint";\nexport default tseslint.config(...tseslint.configs.recommended);\n' };
const UNUSED = RED_TEST + "const unused = 1;\n";
const READER_FILE = "packages/kernel/test/support/reader.ts";

async function red(root: string, writes: readonly Readonly<Record<string, string>>[], env: Readonly<Record<string, string>> = {}): Promise<{ code: number; output: string; prompts: string[] }> {
  const fake = await fakeClaude(join(root, "..", "fake"), writes.map((write) => ({ write })));
  const start = await fx(["story", "start", TARGET], root);
  if (start.code !== 0) throw new Error(start.stdout + start.stderr);
  const result = await fx(["story", "red", TARGET], root, { ...fake.env, ...env });
  return { code: result.code, output: result.stdout + result.stderr, prompts: await fake.prompts() };
}

describe("red gate lint on the story's test files", () => {
  it("REQ-017/S-1/AC-4 sends a lint error in a red test back to the test author", async () => {
    await withStoryRepo(async (repo) => {
      const result = await red(repo.root, [{ [RED_TEST_FILE]: UNUSED }, { [RED_TEST_FILE]: RED_TEST }]);
      expect(result.code, result.output).toBe(0);
      expect(result.prompts).toHaveLength(2);
      expect(result.prompts[1]).toContain(`RED_LINT ${RED_TEST_FILE}:5 @typescript-eslint/no-unused-vars`);
      expect(await git(["show", "fx/REQ-010/S-1:" + RED_TEST_FILE], repo.root)).toBe(RED_TEST.trimEnd());
    }, ESLINT_CONFIG);
  });

  it("REQ-017/S-1/AC-5 skips the lint when the project has no ESLint config", async () => {
    await withStoryRepo(async (repo) => {
      const result = await red(repo.root, [{ [RED_TEST_FILE]: UNUSED }]);
      expect(result.code, result.output).toBe(0);
      expect(result.prompts).toHaveLength(1);
    });
  });

  it("REQ-064/S-1/AC-4 leaves no temporary folder behind, that of the linter's report included", async () => {
    await withStoryRepo(async (repo) => {
      const temp = join(repo.root, "..", "temp");
      await mkdir(temp);
      // The box guard honours FX_BOX_RISK_FILE only under the child's temporary root, and the run's record lies outside this one: the child gets its own.
      const record = join(temp, "risk-accepted.json");
      await writeFile(record, `${JSON.stringify({ format: 1, accepted_at: new Date().toISOString() })}\n`, { mode: 0o600 });
      const result = await red(repo.root, [{ [RED_TEST_FILE]: UNUSED }, { [RED_TEST_FILE]: RED_TEST }], { TMPDIR: temp, FX_BOX_RISK_FILE: record });
      expect(result.code, result.output).toBe(0);
      expect(result.prompts).toHaveLength(2);
      expect((await readdir(temp)).filter((name) => name.startsWith("fx-"))).toEqual([]);
    }, ESLINT_CONFIG);
  });

  it("REQ-064/S-2/AC-2 sends a lint error in a support file back to the test author", async () => {
    await withStoryRepo(async (repo) => {
      const reader = "export const four = 4;\n";
      const test = `import { four } from "../support/reader.ts";\nexport { four };\n${RED_TEST}`;
      const result = await red(repo.root, [{ [RED_TEST_FILE]: test, [READER_FILE]: `${reader}const unused = 1;\n` }, { [RED_TEST_FILE]: test, [READER_FILE]: reader }]);
      expect(result.code, result.output).toBe(0);
      expect(result.prompts).toHaveLength(2);
      expect(result.prompts[1]).toContain(`RED_LINT ${READER_FILE}:2 @typescript-eslint/no-unused-vars`);
    }, ESLINT_CONFIG);
  });
});
