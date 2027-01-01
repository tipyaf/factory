import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  fakeClaude,
  fx,
  jsonLines,
  MATH_FILE,
  MATH_GOOD,
  PROJECT_FILES,
  RED_TEST,
  RED_TEST_FILE,
  STEPS,
  TARGET,
  withoutTestChecks,
  withStoryRepo,
  type FakeRun,
  type StoryRepo,
} from "../../support/story-repo.ts";
import { repoRoot } from "../../support/temp-workspace.ts";

const GOOD: FakeRun = { write: { [MATH_FILE]: MATH_GOOD } };

/** A root tsconfig whose type check covers the story's tests too. */
const TSCONFIG_WITH_TESTS = {
  "tsconfig.json": (PROJECT_FILES["tsconfig.json"] ?? "").replace('"include":["packages/kernel/src"]', '"include":["packages/kernel/src","packages/kernel/test"]'),
};

/** The red test with a helper whose parameter is an implicit `any` (TS7006) on line 5, inside the AC-2 test. */
const RED_TEST_IN_AC = [
  'import { expect, it } from "vitest";',
  'import { double, half } from "../../src/math.ts";',
  'it("REQ-010/S-1/AC-1 doubles", () => { expect(double(2)).toBe(4); });',
  'it("REQ-010/S-1/AC-2 halves", () => {',
  "  function twice(value) { return value * 2; }",
  "  expect(half(twice(2))).toBe(2);",
  "});",
  "",
].join("\n");

/** The red test with the same helper on line 3, before any test. */
const RED_TEST_OUTSIDE_AC = [
  'import { expect, it } from "vitest";',
  'import { double, half } from "../../src/math.ts";',
  "function twice(value) { return value * 2; }",
  'it("REQ-010/S-1/AC-1 doubles", () => { expect(double(2)).toBe(4); });',
  'it("REQ-010/S-1/AC-2 halves", () => { expect(half(twice(2))).toBe(2); });',
  "",
].join("\n");

interface Green {
  readonly code: number;
  readonly output: string;
  readonly prompts: string[];
  readonly steps: Record<string, unknown>[];
}

async function green(repo: StoryRepo, redTest: string, runs: readonly FakeRun[]): Promise<Green> {
  const red = await fakeClaude(join(repo.root, "..", "fake-red"), [{ write: { [RED_TEST_FILE]: redTest } }]);
  for (const step of ["start", "red"]) {
    const result = await fx(["story", step, TARGET], repo.root, red.env);
    if (result.code !== 0) throw new Error(`${step} failed: ${result.stdout}${result.stderr}`);
  }
  const fake = await fakeClaude(join(repo.root, "..", "fake-green"), runs);
  const result = await fx(["story", "green", TARGET], repo.root, fake.env);
  return { code: result.code, output: result.stdout + result.stderr, prompts: await fake.prompts(), steps: await jsonLines(repo.root, STEPS) };
}

function outOfReach(steps: readonly Record<string, unknown>[]): string[] {
  const defect = steps.find((record) => record["step"] === "defect" && record["kind"] === "stuck");
  const problems = (defect?.["problems"] ?? []) as Record<string, unknown>[];
  return problems.filter((problem) => problem["code"] === "CHECK_OUT_OF_REACH").map((problem) => JSON.stringify(problem));
}

async function profileWithRule(printed: string): Promise<Record<string, string>> {
  const profile = withoutTestChecks(await readFile(join(repoRoot, ".factory", "profiles", "node-ts.yaml"), "utf8"));
  return {
    ".factory/profiles/node-ts.yaml": profile.replace("rules:\n", 'rules:\n  - { id: CODE-009, check: "node tools/check.mjs" }\n'),
    "tools/check.mjs": `console.log(${JSON.stringify(printed)});\nprocess.exit(1);\n`,
  };
}

/** A profile rule CODE-009 whose command runs `script` and exits with 1. */
async function profileWithScript(script: string): Promise<Record<string, string>> {
  const profile = withoutTestChecks(await readFile(join(repoRoot, ".factory", "profiles", "node-ts.yaml"), "utf8"));
  return {
    ".factory/profiles/node-ts.yaml": profile.replace("rules:\n", 'rules:\n  - { id: CODE-009, check: "node tools/check.mjs" }\n'),
    "tools/check.mjs": `${script}process.exit(1);\n`,
  };
}

describe("REQ-015/S-5 a failure out of the developer's reach stops the step", () => {
  it("REQ-015/S-5/AC-3 a type error in a story test opens a dispute after one developer run", async () => {
    await withStoryRepo(async (repo) => {
      const result = await green(repo, RED_TEST_IN_AC, [GOOD]);
      expect(result.code, result.output).toBe(1);
      expect(result.prompts).toHaveLength(1);
      const dispute = result.steps.find((record) => record["step"] === "dispute");
      expect(dispute).toMatchObject({ test: RED_TEST_FILE, criterion: "REQ-010/S-1/AC-2" });
      expect(String(dispute?.["claim"])).toMatch(/^Opened by the factory/);
      expect(outOfReach(result.steps)).toEqual([]);
    }, TSCONFIG_WITH_TESTS);
  });

  it("REQ-015/S-5/AC-3 a type error outside any test of an AC is a stuck defect, not a dispute", async () => {
    await withStoryRepo(async (repo) => {
      const result = await green(repo, RED_TEST_OUTSIDE_AC, [GOOD]);
      expect(result.code, result.output).toBe(1);
      expect(result.prompts).toHaveLength(1);
      expect(result.steps.some((record) => record["step"] === "dispute")).toBe(false);
      expect(outOfReach(result.steps).some((problem) => problem.includes("rule CODE-001") && problem.includes(RED_TEST_FILE))).toBe(true);
    }, TSCONFIG_WITH_TESTS);
  });

  it("REQ-015/S-5/AC-4 a failure in a file no one in the story may write is a stuck defect after one run", async () => {
    const files = await profileWithRule("scripts/check.ts(1,1): error TS2304: Cannot find name 'x'.");
    await withStoryRepo(async (repo) => {
      const result = await green(repo, RED_TEST, [GOOD]);
      expect(result.code, result.output).toBe(1);
      expect(result.prompts).toHaveLength(1);
      expect(outOfReach(result.steps).some((problem) => problem.includes("rule CODE-009") && problem.includes("scripts/check.ts"))).toBe(true);
    }, files);
  });

  it("REQ-015/S-5/AC-3 the dispute evidence holds the ESLint output line of its place", async () => {
    const files = await profileWithScript(
      `console.log(process.cwd() + ${JSON.stringify("/" + RED_TEST_FILE)});\nconsole.log("  4:1  error  Unexpected any  @typescript-eslint/no-explicit-any");\n`,
    );
    await withStoryRepo(async (repo) => {
      const result = await green(repo, RED_TEST, [GOOD]);
      expect(result.code, result.output).toBe(1);
      const dispute = result.steps.find((record) => record["step"] === "dispute");
      expect(dispute?.["criterion"]).toBe("REQ-010/S-1/AC-2");
      expect(String(dispute?.["evidence"])).toContain("Unexpected any");
      expect(String(dispute?.["claim"]), "the linter's error in the code").toMatch(new RegExp(`the test is right \\(${MATH_FILE}:\\d+ max-lines: `));
    }, { ...files, "eslint.config.js": `import tseslint from "typescript-eslint";\nexport default [{ files: [${JSON.stringify(MATH_FILE)}], languageOptions: { parser: tseslint.parser }, rules: { "max-lines": ["error", 1] } }];\n` });
  });
});
