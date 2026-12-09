import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fakeClaude, fx, git, jsonLines, MATH_FILE, MATH_GOOD, PROJECT_FILES, RED_TEST, RED_TEST_FILE, STEPS, TARGET, withStoryRepo } from "../../support/story-repo.ts";

const STORY_BRANCH = "fx/REQ-010/S-1";
const RULING_FILE = ".fx/ruling.yaml";
const MARKER = "// LINT_AFTER_GREEN";
const MESSAGE = "Unsafe assignment of an `any` value.";

/**
 * A lint rule that, like a typed-lint rule on a test importing a module that does not exist yet, stays silent at red
 * and fires once the code is in place: it reports the marker line of a test file when `math.ts` exists.
 */
const ESLINT_CONFIG = [
  'import { existsSync } from "node:fs";',
  'import tseslint from "typescript-eslint";',
  "const afterGreen = {",
  '  meta: { type: "problem", schema: [] },',
  "  create(context) {",
  "    return {",
  "      Program() {",
  '        const lines = context.sourceCode.text.split("\\n");',
  `        const index = lines.findIndex((line) => line.includes(${JSON.stringify(MARKER)}));`,
  '        if (index >= 0 && existsSync("packages/kernel/src/math.ts")) {',
  `          context.report({ loc: { line: index + 1, column: 0 }, message: ${JSON.stringify(MESSAGE)} });`,
  "        }",
  "      },",
  "    };",
  "  },",
  "};",
  "export default [",
  '  { files: ["packages/kernel/test/**/*.ts"], languageOptions: { parser: tseslint.parser }, plugins: { demo: { rules: { "after-green": afterGreen } } }, rules: { "demo/after-green": "error" } },',
  "];",
  "",
].join("\n");

const PACKAGE = JSON.stringify({ ...(JSON.parse(PROJECT_FILES["package.json"] ?? "{}") as object), scripts: { typecheck: "tsc -p tsconfig.json", lint: "eslint packages/kernel/test" } }, null, 2);
const FILES = { "eslint.config.js": ESLINT_CONFIG, "package.json": PACKAGE };

/** The red test with the marker on its line 5, after the AC-2 test. */
const MARKED_TEST = `${RED_TEST}${MARKER}\n`;

function ruling(reason: string): string {
  return ["format: 1", "verdict: accepted", `reason: ${JSON.stringify(reason)}`, ""].join("\n");
}

// Hotfix during lot 1.5 (REQ-013/S-2, orchestrator choice D): no AC owns the factory's own lint dispute yet.
describe("green opens a dispute when only the linter rejects a story test", () => {
  it("disputes the test without another developer run, and lands once the test author fixed it", async () => {
    await withStoryRepo(async (repo) => {
      const fake = await fakeClaude(join(repo.root, "..", "fake"), [
        { write: { [RED_TEST_FILE]: MARKED_TEST } },
        { write: { [MATH_FILE]: MATH_GOOD } },
        { write: { [RED_TEST_FILE]: RED_TEST, [RULING_FILE]: ruling("The test now lints clean and proves the same.") } },
        { write: { [MATH_FILE]: MATH_GOOD } },
      ]);
      const result = await fx(["story", "run", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      const prompts = await fake.prompts();
      expect(prompts).toHaveLength(4);
      expect(prompts[2]).toContain("Opened by the factory");
      expect(prompts[2]).toContain(`${RED_TEST_FILE}:5 demo/after-green: ${MESSAGE}`);
      const dispute = (await jsonLines(repo.root, STEPS)).find((record) => record["step"] === "dispute");
      expect(dispute).toMatchObject({ n: 1, test: RED_TEST_FILE, title: "REQ-010/S-1/AC-2 halves", criterion: "REQ-010/S-1/AC-2" });
      const subjects = (await git(["log", "--reverse", "--format=%s", `main..${STORY_BRANCH}`], repo.root)).split("\n");
      expect(subjects).toEqual([`test(${TARGET}): red`, `test(${TARGET}): dispute 1`, `feat(${TARGET}): green`]);
      expect((await fx(["story", "status", TARGET], repo.root)).stdout).toContain("landed");
    }, FILES);
  });

  it("keeps the failure with the developer while the code has linter messages too", async () => {
    await withStoryRepo(async (repo) => {
      const fake = await fakeClaude(join(repo.root, "..", "fake"), [
        { write: { [RED_TEST_FILE]: MARKED_TEST } },
        { write: { [MATH_FILE]: `${MATH_GOOD}${MARKER}\n` } },
        { write: { [MATH_FILE]: MATH_GOOD } },
        { write: { [RED_TEST_FILE]: RED_TEST, [RULING_FILE]: ruling("The test now lints clean and proves the same.") } },
        { write: { [MATH_FILE]: MATH_GOOD } },
      ]);
      const result = await fx(["story", "run", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      const prompts = await fake.prompts();
      expect(prompts).toHaveLength(5);
      expect(prompts[2]).toContain("Make the failing tests of story");
      expect(prompts[2]).toContain("rule CODE-001");
      expect(prompts[3]).toContain("Opened by the factory");
    }, { ...FILES, "eslint.config.js": ESLINT_CONFIG.replace('files: ["packages/kernel/test/**/*.ts"]', 'files: ["packages/kernel/**/*.ts"]') });
  });
});
