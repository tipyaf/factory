import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fakeClaude, fx, git, jsonLines, STEPS, TARGET, withStoryRepo, type FakeRun } from "../../support/story-repo.ts";

const RUNS = ".factory/state/runs.jsonl";
const ESLINT_CONFIG = { "eslint.config.js": 'import tseslint from "typescript-eslint";\nexport default tseslint.config(...tseslint.configs.recommended);\n' };

const A_FILE = "packages/kernel/test/unit/a.test.ts";
const B_FILE = "packages/kernel/test/unit/b.test.ts";

/** A failing test of AC-1; `slip` adds an unused variable on line 3. */
function aTest(slip: boolean): string {
  return [
    'import { expect, it } from "vitest";',
    'import { double } from "../../src/math.ts";',
    ...(slip ? ["const x = 1;"] : []),
    'it("REQ-010/S-1/AC-1 doubles", () => { expect(double(2)).toBe(4); });',
    "",
  ].join("\n");
}

const B_TEST = [
  'import { expect, it } from "vitest";',
  'import { half } from "../../src/math.ts";',
  'it("REQ-010/S-1/AC-2 halves", () => { expect(half(4)).toBe(2); });',
  "",
].join("\n");

/** Both ACs in `a.test.ts`, clean. */
const A_BOTH = [
  'import { expect, it } from "vitest";',
  'import { double, half } from "../../src/math.ts";',
  'it("REQ-010/S-1/AC-1 doubles", () => { expect(double(2)).toBe(4); });',
  'it("REQ-010/S-1/AC-2 halves", () => { expect(half(4)).toBe(2); });',
  "",
].join("\n");

async function red(root: string, runs: readonly FakeRun[]): Promise<{ code: number; output: string; prompts: string[] }> {
  const fake = await fakeClaude(join(root, "..", "fake"), runs);
  const start = await fx(["story", "start", TARGET], root);
  if (start.code !== 0) throw new Error(start.stdout + start.stderr);
  const result = await fx(["story", "red", TARGET], root, fake.env);
  return { code: result.code, output: result.stdout + result.stderr, prompts: await fake.prompts() };
}

async function steps(root: string): Promise<Record<string, unknown>[]> {
  return (await jsonLines(root, STEPS)).filter((record) => record["target"] === TARGET && record["step"] !== "started");
}

async function redAttempts(root: string): Promise<unknown[]> {
  const runs = await jsonLines(root, RUNS);
  return runs.filter((record) => record["target"] === TARGET && record["step"] === "red").map((record) => record["attempt"]);
}

function codes(record: Record<string, unknown> | undefined): string[] {
  return ((record?.["problems"] ?? []) as { code: string }[]).map((problem) => problem.code);
}

async function redTree(root: string): Promise<string[]> {
  return (await git(["ls-tree", "-r", "--name-only", "fx/REQ-010/S-1", "packages/kernel/test/unit"], root)).split("\n");
}

describe("REQ-043/S-5 the red pre-check", () => {
  it("REQ-043/S-5/AC-1 a lint slip is fixed on the author's own tests, in the same attempt", async () => {
    await withStoryRepo(async (repo) => {
      const result = await red(repo.root, [{ write: { [A_FILE]: aTest(true), [B_FILE]: B_TEST } }, { write: { [A_FILE]: aTest(false) } }]);
      expect(result.code, result.output).toBe(0);
      expect(result.output).toContain("red committed after 1 attempt");
      expect(await git(["log", "-1", "--format=%s", "fx/REQ-010/S-1"], repo.root)).toBe(`test(${TARGET}): red`);
      const tree = await redTree(repo.root);
      expect(tree).toContain(A_FILE);
      expect(tree).toContain(B_FILE);
      expect(result.prompts).toHaveLength(2);
      expect(result.prompts[1]).toContain("Your tests are kept");
      expect(result.prompts[1]).toContain("RED_LINT");
      const records = await steps(repo.root);
      expect(records.map((record) => record["step"])).toEqual(["red_refused", "red"]);
      expect(records[0]?.["attempt"]).toBe(1);
      expect(records[0]?.["precheck"]).toBe(true);
      expect(new Set(codes(records[0]))).toEqual(new Set(["RED_LINT"]));
      expect(await redAttempts(repo.root)).toEqual([1, 1]);
    }, ESLINT_CONFIG);
  });

  it("REQ-043/S-5/AC-1 clean tests get no pre-check round", async () => {
    await withStoryRepo(async (repo) => {
      const result = await red(repo.root, [{ write: { [A_FILE]: aTest(false), [B_FILE]: B_TEST } }]);
      expect(result.code, result.output).toBe(0);
      expect(result.output).toContain("red committed after 1 attempt");
      expect(result.prompts).toHaveLength(1);
      expect((await steps(repo.root)).map((record) => record["step"])).toEqual(["red"]);
      expect(await redAttempts(repo.root)).toEqual([1]);
    }, ESLINT_CONFIG);
  });

  it("REQ-043/S-5/AC-2 the pre-check round runs once per attempt", async () => {
    await withStoryRepo(async (repo) => {
      const result = await red(repo.root, [
        { write: { [A_FILE]: aTest(true), [B_FILE]: B_TEST } },
        { write: { [A_FILE]: aTest(true) } },
        { write: { [A_FILE]: A_BOTH } },
      ]);
      expect(result.code, result.output).toBe(0);
      expect(result.output).toContain("red committed after 2 attempt");
      expect(result.prompts).toHaveLength(3);
      const records = await steps(repo.root);
      expect(records.map((record) => record["step"])).toEqual(["red_refused", "red_refused", "red"]);
      expect(records[0]?.["attempt"]).toBe(1);
      expect(records[0]?.["precheck"]).toBe(true);
      expect(records[1]?.["attempt"]).toBe(1);
      expect(records[1]?.["precheck"]).toBeUndefined();
      expect(codes(records[1])).toContain("RED_LINT");
      expect(await git(["log", "-1", "--format=%s", "fx/REQ-010/S-1"], repo.root)).toBe(`test(${TARGET}): red`);
      const tree = await redTree(repo.root);
      expect(tree).toContain(A_FILE);
      expect(tree).not.toContain(B_FILE);
      expect(await redAttempts(repo.root)).toEqual([1, 1, 2]);
    }, ESLINT_CONFIG);
  });
});
