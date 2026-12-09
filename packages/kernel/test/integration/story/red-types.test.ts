import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  appendLine,
  fakeClaude,
  fx,
  git,
  greenDone,
  jsonLines,
  MATH_FILE,
  RED_TEST,
  RED_TEST_FILE,
  STEPS,
  TARGET,
  withStoryRepo,
} from "../../support/story-repo.ts";

const COMPONENT_TSCONFIG = {
  "packages/kernel/tsconfig.json": JSON.stringify({
    compilerOptions: { strict: true, module: "nodenext", target: "es2024", noEmit: true, allowImportingTsExtensions: true, skipLibCheck: true },
    include: ["src", "test"],
  }),
};

/** RED_TEST plus a helper on line 5 whose parameter is an implicit `any` (TS7006). */
const RED_TEST_UNTYPED = RED_TEST + "function twice(value) { return double(value) * 2; }\n";

const FIX_TEST_FILE = "packages/kernel/test/unit/math-fix.test.ts";

/** Names AC-1, fails on MATH_GOOD, and declares a helper whose parameter is an implicit `any` on line 3. */
const FIX_TEST_UNTYPED = [
  'import { expect, it } from "vitest";',
  'import { double } from "../../src/math.ts";',
  "function plusOne(value) { return value + 1; }",
  'it("REQ-010/S-1/AC-1 doubles to a whole number", () => { expect(double(1.25)).toBe(plusOne(2)); });',
  "",
].join("\n");

async function red(root: string, tests: readonly string[]): Promise<{ code: number; output: string; prompts: string[] }> {
  const fake = await fakeClaude(join(root, "..", "fake"), tests.map((text) => ({ write: { [RED_TEST_FILE]: text } })));
  const start = await fx(["story", "start", TARGET], root);
  if (start.code !== 0) throw new Error(start.stdout + start.stderr);
  const result = await fx(["story", "red", TARGET], root, fake.env);
  return { code: result.code, output: result.stdout + result.stderr, prompts: await fake.prompts() };
}

describe("REQ-015/S-2 red type check of the test files", () => {
  it("REQ-015/S-2/AC-2 the red gate refuses a type error in a red test", async () => {
    await withStoryRepo(async (repo) => {
      const result = await red(repo.root, [RED_TEST_UNTYPED]);
      expect(result.code, result.output).toBe(1);
      expect(result.output).toContain("RED_TYPECHECK");
      expect(result.output).toContain(`${RED_TEST_FILE}:5 TS7006`);
      expect(result.prompts).toHaveLength(2);
      expect(result.prompts[0]).not.toContain("RED_TYPECHECK");
      expect(result.prompts[1]).toContain("RED_TYPECHECK");
      expect(result.prompts[1]).toContain(`${RED_TEST_FILE}:5 TS7006`);
      const steps = await jsonLines(repo.root, STEPS);
      expect(steps.at(-1)).toMatchObject({ step: "defect", kind: "red_failed", target: TARGET });
      expect(steps.some((record) => record["step"] === "red")).toBe(false);
      expect(await git(["log", "-1", "--format=%s", "fx/REQ-010/S-1"], repo.root)).toBe("initial");
    }, COMPONENT_TSCONFIG);
  });

  it("REQ-015/S-2/AC-2 the same red test without the helper is committed as red", async () => {
    await withStoryRepo(async (repo) => {
      const result = await red(repo.root, [RED_TEST_UNTYPED, RED_TEST]);
      expect(result.code, result.output).toBe(0);
      expect(result.prompts).toHaveLength(2);
      expect(result.prompts[1]).toContain(`${RED_TEST_FILE}:5 TS7006`);
      expect(await git(["log", "-1", "--format=%s", "fx/REQ-010/S-1"], repo.root)).toBe(`test(${TARGET}): red`);
      expect(await git(["show", "fx/REQ-010/S-1:" + RED_TEST_FILE], repo.root)).toBe(RED_TEST.trimEnd());
    }, COMPONENT_TSCONFIG);
  });

  it("REQ-015/S-2/AC-3 the fix round refuses a type error in its test", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await greenDone(repo);
      const finding = {
        title: "Double is not a whole number",
        severity: "high",
        criterion: `${TARGET}/AC-1`,
        proof: { command: `grep -q Math.round ${MATH_FILE}`, output: "expected 3, got 2.5" },
        class: "fix",
      };
      await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L0", target: TARGET, step: "review", findings: [finding] });
      const before = await git(["rev-parse", "HEAD"], worktree);
      const fake = await fakeClaude(join(repo.root, "..", "fake-fix"), [{ write: { [FIX_TEST_FILE]: FIX_TEST_UNTYPED } }]);
      const result = await fx(["story", "fix", TARGET], repo.root, fake.env);
      const output = result.stdout + result.stderr;
      expect(result.code, output).toBe(1);
      expect(output).toContain("RED_TYPECHECK");
      const prompts = await fake.prompts();
      expect(prompts).toHaveLength(2);
      expect(prompts[1]).toContain(`RED_TYPECHECK ${FIX_TEST_FILE}:3 TS7006`);
      const steps = await jsonLines(repo.root, STEPS);
      expect(steps.at(-1)).toMatchObject({ step: "defect", kind: "review_red_failed", target: TARGET });
      expect(steps.some((record) => record["step"] === "review_red")).toBe(false);
      expect(await git(["rev-parse", "HEAD"], worktree)).toBe(before);
    }, COMPONENT_TSCONFIG);
  });
});
